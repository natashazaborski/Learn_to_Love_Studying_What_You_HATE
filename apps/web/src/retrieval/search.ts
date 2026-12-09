import MiniSearch, { type Options, type SearchResult } from 'minisearch';
import { canonicalJson, foldText, type Concept, type DocumentChunk, type SourceDocument, type SourceReference } from '@study-coach/core';
import type { StudyCoachDB } from '../db';
import { nowIso, sha256Hex } from '../lib/crypto';

export const SEARCH_INDEX_VERSION = '1';

interface IndexedChunk {
  id: string;
  text: string;
  heading: string;
  headingPath: string;
  documentTitle: string;
  documentId: string;
  documentKind: string;
}

const OPTIONS: Options<IndexedChunk> = {
  fields: ['text', 'heading', 'headingPath', 'documentTitle'],
  storeFields: ['documentId', 'documentKind'],
  processTerm: (term) => {
    const folded = foldText(term).trim();
    return folded.length > 1 ? folded : null;
  },
  searchOptions: {
    boost: { heading: 3, headingPath: 2, documentTitle: 1.5, text: 1 },
    prefix: (term) => term.length > 3,
    fuzzy: (term) => (term.length > 5 ? 0.15 : false),
    combineWith: 'OR',
  },
};

export interface RetrievalResult {
  chunkId: string;
  text: string;
  source: SourceReference;
  score: number;
  conceptIds: string[];
  documentTitle: string;
  documentKind: string;
}

export interface SearchFilters {
  documentIds?: readonly string[];
  documentKinds?: readonly string[];
  limit?: number;
}

const memory = new Map<string, { fingerprint: string; index: MiniSearch<IndexedChunk> }>();

async function fingerprintOf(chunks: DocumentChunk[], documents: SourceDocument[]): Promise<string> {
  return sha256Hex(
    canonicalJson({
      v: SEARCH_INDEX_VERSION,
      chunks: chunks.map((c) => [c.id, c.contentHash]).sort(),
      documents: documents.map((d) => [d.id, d.title, d.kind]).sort(),
    }),
  );
}

/**
 * Returns the course's search index, rebuilding it when chunks or documents
 * changed (detected by fingerprint). Indexes are per course, so a search can
 * never return another course's material.
 */
export async function getCourseIndex(db: StudyCoachDB, courseId: string): Promise<MiniSearch<IndexedChunk>> {
  const [chunks, documents] = await Promise.all([
    db.chunks.where('courseId').equals(courseId).toArray(),
    db.documents.where('courseId').equals(courseId).toArray(),
  ]);
  const fingerprint = await fingerprintOf(chunks, documents);
  const cached = memory.get(courseId);
  if (cached?.fingerprint === fingerprint) return cached.index;

  const stored = await db.searchIndexes.get(courseId);
  if (stored && stored.fingerprint === fingerprint && stored.version === SEARCH_INDEX_VERSION) {
    try {
      const index = MiniSearch.loadJSON<IndexedChunk>(stored.serialized, OPTIONS);
      memory.set(courseId, { fingerprint, index });
      return index;
    } catch {
      /* Corrupt or incompatible: rebuild below. */
    }
  }

  const docs = new Map(documents.map((d) => [d.id, d]));
  const index = new MiniSearch<IndexedChunk>(OPTIONS);
  index.addAll(
    chunks
      .filter((c) => docs.has(c.documentId))
      .map((c) => ({
        id: c.id,
        text: c.text,
        heading: c.heading ?? '',
        headingPath: c.headingPath.join(' > '),
        documentTitle: docs.get(c.documentId)!.title,
        documentId: c.documentId,
        documentKind: docs.get(c.documentId)!.kind,
      })),
  );
  memory.set(courseId, { fingerprint, index });
  await db.searchIndexes.put({
    courseId,
    version: SEARCH_INDEX_VERSION,
    fingerprint,
    serialized: JSON.stringify(index),
    chunkCount: chunks.length,
    updatedAt: nowIso(),
  });
  return index;
}

export function forgetCourseIndex(courseId: string): void {
  memory.delete(courseId);
}

function sourceOf(chunk: DocumentChunk): SourceReference {
  return {
    documentId: chunk.documentId,
    chunkId: chunk.id,
    ...(chunk.page !== undefined ? { page: chunk.page } : {}),
    ...(chunk.slide !== undefined ? { slide: chunk.slide } : {}),
    excerpt: chunk.text.slice(0, 280),
  };
}

const DEFINITION_CUE = /\b(is|are|refers to|occurs when|means|is defined as)\b/;

/**
 * Lexical search over one course's chunks. Exact phrase and definition
 * matches ("X is …") are boosted so that the defining passage ranks first.
 */
export async function searchCourse(db: StudyCoachDB, courseId: string, query: string, filters: SearchFilters = {}): Promise<RetrievalResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const index = await getCourseIndex(db, courseId);
  const documentIds = filters.documentIds ? new Set(filters.documentIds) : null;
  const kinds = filters.documentKinds ? new Set(filters.documentKinds) : null;
  const phrase = foldText(trimmed).replace(/\s+/g, ' ').trim();

  const hits = index.search(trimmed, {
    filter: (result: SearchResult) =>
      (!documentIds || documentIds.has(result.documentId as string)) && (!kinds || kinds.has(result.documentKind as string)),
  });
  const top = hits.slice(0, Math.max((filters.limit ?? 10) * 3, 30));
  const chunks = await db.chunks.bulkGet(top.map((h) => h.id as string));
  const docs = new Map((await db.documents.where('courseId').equals(courseId).toArray()).map((d) => [d.id, d]));

  const results: RetrievalResult[] = [];
  top.forEach((hit, i) => {
    const chunk = chunks[i];
    if (!chunk || chunk.courseId !== courseId) return;
    const folded = foldText(chunk.text).replace(/\s+/g, ' ');
    let score = hit.score;
    const at = folded.indexOf(phrase);
    if (phrase.length > 2 && at >= 0) {
      score *= 1.5;
      if (DEFINITION_CUE.test(folded.slice(at + phrase.length, at + phrase.length + 25))) score *= 2;
    }
    results.push({
      chunkId: chunk.id,
      text: chunk.text,
      source: sourceOf(chunk),
      score: Math.round(score * 1000) / 1000,
      conceptIds: chunk.conceptIds,
      documentTitle: docs.get(chunk.documentId)?.title ?? '',
      documentKind: docs.get(chunk.documentId)?.kind ?? 'unknown',
    });
  });
  return results.sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId)).slice(0, filters.limit ?? 10);
}

/**
 * Retrieval for one concept: its own cited chunks first (highest trust), then
 * lexical matches for its title and key terms. Uses concept relationships via
 * the chunk → concept mapping, compensating for keyword-only search.
 */
export async function retrieveForConcept(db: StudyCoachDB, concept: Concept, limit = 5): Promise<RetrievalResult[]> {
  const cited = await db.chunks.bulkGet([...new Set(concept.sources.map((s) => s.chunkId))]);
  const docs = new Map((await db.documents.where('courseId').equals(concept.courseId).toArray()).map((d) => [d.id, d]));
  const results: RetrievalResult[] = [];
  const seen = new Set<string>();
  for (const chunk of cited) {
    if (!chunk || chunk.courseId !== concept.courseId || seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    results.push({
      chunkId: chunk.id,
      text: chunk.text,
      source: sourceOf(chunk),
      score: 1000,
      conceptIds: chunk.conceptIds,
      documentTitle: docs.get(chunk.documentId)?.title ?? '',
      documentKind: docs.get(chunk.documentId)?.kind ?? 'unknown',
    });
  }
  if (results.length < limit) {
    const query = [concept.title, ...concept.keyTerms.slice(0, 4)].join(' ');
    for (const hit of await searchCourse(db, concept.courseId, query, { limit: limit * 2 })) {
      if (seen.has(hit.chunkId)) continue;
      seen.add(hit.chunkId);
      results.push(hit);
      if (results.length >= limit) break;
    }
  }
  return results.slice(0, limit);
}

/**
 * Builds a bounded context from retrieval results: whole chunks are included
 * in rank order until the character budget is used; a chunk that would not
 * fit is truncated at a sentence boundary rather than dropped silently.
 */
export function buildBoundedContext(results: readonly RetrievalResult[], maxChars: number, maxItems = 3): Array<{ result: RetrievalResult; text: string; truncated: boolean }> {
  const out: Array<{ result: RetrievalResult; text: string; truncated: boolean }> = [];
  let used = 0;
  for (const result of results) {
    if (out.length >= maxItems || used >= maxChars) break;
    const remaining = maxChars - used;
    if (result.text.length <= remaining) {
      out.push({ result, text: result.text, truncated: false });
      used += result.text.length;
      continue;
    }
    if (remaining < 200) break;
    const cut = result.text.slice(0, remaining);
    const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
    const text = sentenceEnd > 100 ? cut.slice(0, sentenceEnd + 1) : cut;
    out.push({ result, text, truncated: true });
    used += text.length;
  }
  return out;
}
