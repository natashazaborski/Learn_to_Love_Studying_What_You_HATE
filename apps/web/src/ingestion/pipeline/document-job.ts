import {
  AI_BUDGETS,
  ConceptCandidateSchema,
  DocumentChunkSchema,
  PIPELINE_STAGES,
  PIPELINE_VERSIONS,
  cleanTitle,
  normalizeTitle,
  suggestDocumentKind,
  type DocumentChunk,
  type GenerationProvenance,
  type PipelineStage,
  type SourceDocument,
} from '@study-coach/core';
import { getDocumentBytes, updateDocument } from '../../db';
import { nowIso, sha256Hex } from '../../lib/crypto';
import { deterministicUuid } from '../../lib/ids';
import { chunkDocument } from '../chunker';
import { IngestionError, type ParsedDocument } from '../types';
import { outcomeFromAiError, type JobContext, type StageOutcome } from './types';

const stageIndex = (stage: PipelineStage) => PIPELINE_STAGES.indexOf(stage);

/** Concept-bearing chunks only; visual placeholders, duplicates and exclusions are skipped. */
const isExtractable = (chunk: DocumentChunk) => chunk.status === 'pending' && !['needs_visual', 'duplicate', 'excluded', 'exam_scope'].includes(chunk.coverage);

async function parse(ctx: JobContext, document: SourceDocument): Promise<ParsedDocument> {
  const bytes = await getDocumentBytes(ctx.deps.db, document.id);
  if (!bytes) throw new IngestionError('CORRUPTED', 'The stored file is missing.');
  return ctx.deps.parse(new Uint8Array(bytes), document.format, ctx.signal);
}

/** Page/slide of a quote inside a chunk, using the chunk's location marks when it spans several. */
export function locate(chunk: DocumentChunk, quote: string): { page?: number; slide?: number } {
  const fallback = { ...(chunk.page !== undefined ? { page: chunk.page } : {}), ...(chunk.slide !== undefined ? { slide: chunk.slide } : {}) };
  if (!chunk.locationMarks?.length) return fallback;
  const probe = quote.replace(/s+/g, ' ').trim().slice(0, 40).toLowerCase();
  const at = chunk.text.replace(/s/g, ' ').toLowerCase().indexOf(probe);
  if (at < 0) return fallback;
  const mark = [...chunk.locationMarks].reverse().find((m) => m.offset <= at);
  return mark ? { ...(mark.page !== undefined ? { page: mark.page } : {}), ...(mark.slide !== undefined ? { slide: mark.slide } : {}) } : fallback;
}

function locationLabel(chunk: DocumentChunk): string {
  if (chunk.slide) return chunk.slideEnd && chunk.slideEnd !== chunk.slide ? `Slides ${chunk.slide}–${chunk.slideEnd}` : `Slide ${chunk.slide}`;
  if (chunk.page) return chunk.pageEnd && chunk.pageEnd !== chunk.page ? `Pages ${chunk.page}–${chunk.pageEnd}` : `Page ${chunk.page}`;
  return `Section ${chunk.ordinal + 1}`;
}

/**
 * Processes one uploaded document through PARSE → CLASSIFY → CHUNK →
 * EXTRACT_CONCEPTS. Each completed stage is checkpointed; a resumed job
 * skips finished stages, and extraction skips chunks already extracted, so
 * retries never duplicate records or repeat paid requests.
 */
export async function runDocumentJob(ctx: JobContext): Promise<StageOutcome> {
  const { db } = ctx.deps;
  const documentId = ctx.job.documentId;
  if (!documentId) return { kind: 'fail', code: 'INVALID_JOB', message: 'Job has no document.' };
  let document = await db.documents.get(documentId);
  if (!document) return { kind: 'fail', code: 'NOT_FOUND', message: 'The document was deleted.' };
  const course = await db.courses.get(document.courseId);
  if (!course) return { kind: 'fail', code: 'NOT_FOUND', message: 'The course was deleted.' };

  let parsed: ParsedDocument | null = null;
  const ensureParsed = async () => (parsed ??= await parse(ctx, document!));

  try {
    // ---------------------------------------------------------------- PARSE
    if (stageIndex(ctx.job.stage) <= stageIndex('PARSE')) {
      document = await updateDocument(db, documentId, { status: 'parsing', errorMessage: '' });
      const result = await ensureParsed();
      document = await updateDocument(db, documentId, {
        status: 'parsed',
        ...(result.pageCount ? { pageCount: result.pageCount } : {}),
        ...(result.slideCount ? { slideCount: result.slideCount } : {}),
        extractionWarnings: result.warnings,
        requiresVisualExtraction: result.requiresVisualExtraction,
        visualRegions: result.visualRegions,
        parserVersion: result.parserVersion,
      });
      if (!(await ctx.checkpoint('CLASSIFY'))) return { kind: 'cancelled' };
    }

    // ------------------------------------------------------------- CLASSIFY
    if (stageIndex(ctx.job.stage) <= stageIndex('CLASSIFY')) {
      if (document.classification.source !== 'student') {
        const result = await ensureParsed();
        const headings = result.units.filter((u) => u.kind === 'heading').map((u) => u.text.slice(0, 200)).slice(0, 30);
        const excerpt = result.units.map((u) => u.text).join('\n').slice(0, AI_BUDGETS.classifyExcerptMaxChars);
        const heuristic = suggestDocumentKind({ fileName: document.fileName, format: document.format, headings, excerpt });
        let classification = { kind: heuristic.kind, source: 'heuristic' as 'heuristic' | 'ai', confidence: heuristic.confidence, reason: heuristic.reason };
        if (heuristic.confidence !== 'high' && document.format !== 'image') {
          const ai = await ctx.deps.ai.call('document.classify', { fileName: document.fileName, format: document.format, headings, excerpt }, { signal: ctx.signal });
          // Classification is a convenience: if the model is unavailable, keep the heuristic and let the student correct it.
          if (ai.ok) classification = { kind: ai.output.kind, source: 'ai', confidence: ai.output.confidence, reason: ai.output.reason || 'Suggested by AI' };
        }
        document = await updateDocument(db, documentId, {
          kind: classification.kind,
          classification: { source: classification.source, confidence: classification.confidence, reason: classification.reason },
        });
      }
      if (!(await ctx.checkpoint('CHUNK'))) return { kind: 'cancelled' };
    }

    // ---------------------------------------------------------------- CHUNK
    if (stageIndex(ctx.job.stage) <= stageIndex('CHUNK')) {
      const drafts = chunkDocument(await ensureParsed(), document.kind);
      const at = nowIso();
      // Hash and id computation happens before the transaction (WebCrypto cannot run inside one).
      const prepared = await Promise.all(
        drafts.map(async (draft) => {
          const contentHash = await sha256Hex(draft.text);
          const id = await deterministicUuid(`chunk|${documentId}|${PIPELINE_VERSIONS.chunking}|${draft.ordinal}|${contentHash}`);
          return { draft, contentHash, id };
        }),
      );
      await db.transaction('rw', db.chunks, db.conceptCandidates, async () => {
        const existing = new Map((await db.chunks.where('documentId').equals(documentId).toArray()).map((c) => [c.id, c]));
        const otherHashes = new Map(
          (await db.chunks.where('courseId').equals(document!.courseId).toArray()).filter((c) => c.documentId !== documentId).map((c) => [c.contentHash, c.id]),
        );
        const keep = new Set(prepared.map((p) => p.id));
        const stale = [...existing.keys()].filter((id) => !keep.has(id));
        if (stale.length > 0) {
          await db.chunks.bulkDelete(stale);
          await db.conceptCandidates.where('chunkIds').anyOf(stale).delete();
        }
        for (const { draft, contentHash, id } of prepared) {
          const previous = existing.get(id);
          const duplicateOf = otherHashes.get(contentHash);
          const coverage =
            previous?.coverage ??
            (document!.excludedFromScope
              ? 'excluded'
              : draft.needsVisual
                ? 'needs_visual'
                : draft.contentKind === 'outline'
                  ? 'exam_scope'
                  : duplicateOf
                    ? 'duplicate'
                    : 'pending');
          await db.chunks.put(
            DocumentChunkSchema.parse({
              id,
              courseId: document!.courseId,
              documentId,
              ordinal: draft.ordinal,
              text: draft.text,
              contentHash,
              ...(draft.page !== undefined ? { page: draft.page, pageEnd: draft.pageEnd } : {}),
              ...(draft.slide !== undefined ? { slide: draft.slide, slideEnd: draft.slideEnd } : {}),
              ...(draft.heading ? { heading: draft.heading } : {}),
              headingPath: draft.headingPath.map((h) => h.slice(0, 500)).slice(0, 10),
              ...(draft.marks.length > 1 ? { locationMarks: draft.marks.slice(0, 500) } : {}),
              startOffset: draft.startOffset,
              endOffset: draft.endOffset,
              tokenEstimate: draft.tokenEstimate,
              contentKind: draft.contentKind,
              status: previous?.status ?? (coverage === 'pending' ? 'pending' : 'skipped'),
              coverage,
              ...(duplicateOf && !previous ? { duplicateOfChunkId: duplicateOf, coverageNote: 'Same text already appears in another document.' } : {}),
              ...(draft.needsVisual ? { coverageNote: 'Image or diagram: needs visual extraction (later phase).' } : {}),
              ...(coverage === 'exam_scope' ? { coverageNote: 'Exam outline: used to determine exam scope.' } : {}),
              conceptIds: previous?.conceptIds ?? [],
              warnings: draft.warnings.map((w) => w.slice(0, 500)).slice(0, 50),
              parserVersion: PIPELINE_VERSIONS.parser,
              chunkingVersion: PIPELINE_VERSIONS.chunking,
              createdAt: previous?.createdAt ?? at,
              updatedAt: at,
            }),
          );
        }
      });
      document = await updateDocument(db, documentId, { status: 'awaiting_ai', chunkingVersion: PIPELINE_VERSIONS.chunking });
      if (!(await ctx.checkpoint('EXTRACT_CONCEPTS'))) return { kind: 'cancelled' };
    }

    // ----------------------------------------------------- EXTRACT_CONCEPTS
    const all = await db.chunks.where('documentId').equals(documentId).sortBy('ordinal');
    const extractable = all.filter((c) => !['needs_visual', 'duplicate', 'excluded', 'exam_scope'].includes(c.coverage));
    const total = extractable.length;
    let pending = extractable.filter(isExtractable);
    if (pending.length > 0) document = await updateDocument(db, documentId, { status: 'extracting_concepts' });

    while (pending.length > 0) {
      if (!(await ctx.checkpoint('EXTRACT_CONCEPTS', { completed: total - pending.length, total }))) return { kind: 'cancelled' };
      const batch: DocumentChunk[] = [];
      let size = 0;
      for (const chunk of pending) {
        const length = Math.min(chunk.text.length, AI_BUDGETS.extractionSourceMaxChars);
        if (batch.length >= 3 || (batch.length > 0 && size + length > AI_BUDGETS.extractionTotalMaxChars)) break;
        batch.push(chunk);
        size += length;
      }
      const existingTitles = (await db.concepts.where('courseId').equals(document.courseId).toArray())
        .filter((c) => c.reviewStatus !== 'rejected')
        .map((c) => cleanTitle(c.title).slice(0, 60).trim())
        .filter(Boolean)
        .slice(0, AI_BUDGETS.existingTitlesMax);
      const result = await ctx.deps.ai.call(
        'course.extract_concepts',
        {
          courseTitle: course.title.slice(0, 200),
          documentKind: document.kind,
          sources: batch.map((chunk, i) => ({
            key: `S${i + 1}`,
            headingPath: chunk.headingPath.join(' > ').slice(0, 300),
            location: locationLabel(chunk),
            text: chunk.text.slice(0, AI_BUDGETS.extractionSourceMaxChars),
          })),
          existingConceptTitles: existingTitles,
        },
        { signal: ctx.signal },
      );
      if (!result.ok) {
        if (result.error.code === 'PAYLOAD_TOO_LARGE' || result.error.code === 'INVALID_REQUEST') {
          // This batch cannot be processed as-is; record it in the coverage audit and move on.
          await db.chunks.bulkUpdate(batch.map((c) => ({ key: c.id, changes: { status: 'failed' as const, coverage: 'failed' as const, coverageNote: result.error.message.slice(0, 500), updatedAt: nowIso() } })));
          pending = pending.filter((c) => !batch.includes(c));
          continue;
        }
        const outcome = outcomeFromAiError(result.error);
        if (outcome.kind === 'fail' || outcome.kind === 'retry') {
          const done = total - pending.length;
          await updateDocument(db, documentId, { status: done > 0 ? 'partially_processed' : document.status, errorMessage: result.error.message.slice(0, 500) });
        }
        return outcome;
      }

      const generation: GenerationProvenance = {
        kind: 'model',
        provider: result.provider,
        model: result.model,
        promptVersion: result.promptVersion,
        schemaVersion: 1,
        cached: result.cached,
      };
      const candidates = await Promise.all(
        result.output.concepts.map(async (concept, index) => {
          const chunks = concept.sourceKeys.map((k) => batch[Number(k.slice(1)) - 1]).filter((c): c is DocumentChunk => Boolean(c));
          return ConceptCandidateSchema.parse({
            id: await deterministicUuid(`candidate|${batch.map((c) => c.id).join(',')}|${PIPELINE_VERSIONS.extraction}|${index}|${normalizeTitle(concept.title)}`),
            courseId: document!.courseId,
            documentId,
            chunkIds: chunks.map((c) => c.id),
            conceptId: null,
            title: cleanTitle(concept.title),
            normalizedTitle: normalizeTitle(concept.title),
            definition: concept.definition,
            plainSummary: concept.plainSummary,
            learningObjectives: concept.learningObjectives,
            keyFacts: concept.keyFacts,
            keyTerms: concept.keyTerms,
            formulas: concept.formulas,
            examples: concept.examples,
            prerequisiteTitles: concept.prerequisiteTitles,
            relatedTitles: concept.relatedTitles,
            assessmentFormats: concept.assessmentFormats,
            complexity: concept.complexity,
            estimatedMinutes: concept.estimatedMinutes,
            requiresDiagram: concept.requiresDiagram,
            mechanismTags: concept.mechanismTags,
            topic: concept.topic || chunks[0]?.headingPath[0] || '',
            sources: chunks.map((c) => ({ documentId, chunkId: c.id, ...locate(c, concept.evidenceQuote), excerpt: concept.evidenceQuote })),
            evidenceQuote: concept.evidenceQuote,
            uncertainties: concept.uncertainties,
            generation,
            createdAt: nowIso(),
          });
        }),
      );
      const assessments = new Map(result.output.chunkAssessments.map((a) => [a.sourceKey, a]));
      await db.transaction('rw', db.chunks, db.conceptCandidates, async () => {
        // put() with deterministic ids: a repeated batch overwrites, never duplicates.
        for (const candidate of candidates) {
          const existing = await db.conceptCandidates.get(candidate.id);
          await db.conceptCandidates.put(existing ? { ...candidate, conceptId: existing.conceptId } : candidate);
        }
        const at = nowIso();
        for (const [i, chunk] of batch.entries()) {
          const assessment = assessments.get(`S${i + 1}`);
          const contributed = candidates.some((c) => c.chunkIds.includes(chunk.id));
          const coverage = contributed
            ? 'contributed'
            : assessment?.contentType === 'supplementary'
              ? 'supplementary'
              : assessment?.contentType === 'assessment_only' || chunk.contentKind === 'assessment_question' || chunk.contentKind === 'answer_key'
                ? 'assessment_only'
                : assessment?.contentType === 'administrative' || assessment?.contentType === 'empty'
                  ? 'administrative'
                  : assessment?.contentType === 'needs_visual'
                    ? 'needs_visual'
                    : 'pending';
          await db.chunks.update(chunk.id, {
            status: 'extracted',
            coverage,
            ...(coverage === 'pending' ? { coverageNote: 'Looks examinable but no concept was extracted; may need another pass.' } : assessment?.note ? { coverageNote: assessment.note.slice(0, 500) } : {}),
            updatedAt: at,
          });
        }
      });
      ctx.progressMade();
      pending = pending.filter((c) => !batch.includes(c));
    }

    const finalChunks = await db.chunks.where('documentId').equals(documentId).toArray();
    const textChunks = finalChunks.filter((c) => c.coverage !== 'needs_visual');
    const failed = finalChunks.some((c) => c.status === 'failed');
    await updateDocument(db, documentId, {
      status: textChunks.length === 0 && document.requiresVisualExtraction ? 'requires_visual_extraction' : failed ? 'partially_processed' : 'completed',
      errorMessage: '',
    });
    await ctx.checkpoint('COMPLETE', { completed: total, total });
    return { kind: 'done' };
  } catch (error) {
    if (error instanceof IngestionError) {
      if (error.code === 'CANCELLED') return { kind: 'cancelled' };
      await updateDocument(db, documentId, { status: 'failed', errorMessage: error.message }).catch(() => undefined);
      return { kind: 'fail', code: error.code, message: error.message };
    }
    throw error;
  }
}
