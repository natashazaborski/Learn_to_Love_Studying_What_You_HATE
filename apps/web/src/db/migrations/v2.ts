/**
 * Data migration v1 → v2 (Phase 02). Pure functions, one per table, so they
 * can be tested directly. They only add or rename fields; no record is
 * deleted. If any of them throws, Dexie rolls back the whole upgrade and the
 * database stays at v1 with every record intact.
 */
import { DEFAULT_AI_BUDGET, normalizeTitle } from '@study-coach/core';

type Rec = Record<string, unknown>;
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string' && x.trim() !== '');

/** Deterministic id for migrated sub-items, derived from the owning id (keeps v4 UUID shape). */
function derivedId(ownerId: string, index: number): string {
  const hex = ownerId.replace(/-/g, '').padEnd(32, '0');
  const tail = (parseInt(hex.slice(20, 32), 16) + index + 1).toString(16).padStart(12, '0').slice(-12);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${tail}`;
}

const INTENSITY_TO_IMPORTANCE: Record<string, number> = { deep: 5, moderate: 3, casual: 2 };
const KNOWLEDGE_TO_FAMILIARITY: Record<string, string> = { novice: 'beginner', intermediate: 'intermediate', advanced: 'advanced', unknown: 'unknown' };
const PROVENANCE: Record<string, string> = { user: 'student_stated', imported: 'student_stated', inferred_unconfirmed: 'inferred', synthetic: 'synthetic' };

export function migrateProfile(p: Rec): Rec {
  if (p.version !== undefined) return p;
  const id = str(p.id);
  const item = (text: string, i: number, offset: number) => ({
    id: derivedId(id, offset + i),
    text,
    provenance: p.source === 'synthetic' ? 'synthetic' : 'student_stated',
  });
  const interests = arr(p.interests).map((raw) => {
    const i = raw as Rec;
    return {
      id: str(i.id),
      name: str(i.label, 'Interest'),
      description: '',
      category: 'other',
      importance: INTENSITY_TO_IMPORTANCE[str(i.intensity)] ?? 3,
      familiarity: KNOWLEDGE_TO_FAMILIARITY[str(i.knowledgeLevel)] ?? 'unknown',
      vocabulary: [],
      examples: strings(i.approvedExampleContexts),
      relatedInterestIds: [],
      structuralThemes: [],
      approvedForPersonalization: i.confirmed !== false,
      provenance: PROVENANCE[str(i.provenance)] ?? 'student_stated',
    };
  });
  const { interests: _i, preferences, excludedTopics, goals, ...rest } = p;
  return {
    ...rest,
    version: 1,
    approvalStatus: 'approved',
    approvedAt: str(p.updatedAt, str(p.createdAt)),
    summary: '',
    interests,
    goals: strings(goals).map((t, i) => item(t, i, 100)),
    existingKnowledge: [],
    projects: [],
    explanationPreferences: strings(preferences).map((t, i) => item(t, i, 200)),
    strugglesWith: [],
    personalizationExclusions: strings(excludedTopics),
    uncertainties: [],
  };
}

export function migrateSettings(s: Rec): Rec {
  return s.aiBudget ? s : { ...s, aiBudget: { ...DEFAULT_AI_BUDGET } };
}

export function migrateCourse(c: Rec): Rec {
  return 'selfConfidence' in c ? c : { ...c, selfConfidence: null };
}

const KIND: Record<string, string> = {
  exam_scope: 'exam_outline',
  lecture: 'lecture_notes',
  previous_assessment: 'previous_exam',
  solutions: 'answer_key',
  supplemental: 'supplementary',
  unknown: 'unknown',
};
const STATUS: Record<string, string> = { stored: 'uploaded', parsing: 'parsing', parsed: 'parsed', needs_review: 'partially_processed', failed: 'failed' };

export function formatFromName(fileName: string, mimeType: string): string {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'pdf' || mimeType === 'application/pdf') return 'pdf';
  if (ext === 'pptx') return 'pptx';
  if (ext === 'docx') return 'docx';
  if (ext === 'md' || ext === 'markdown' || mimeType === 'text/markdown') return 'markdown';
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'image';
  return 'text';
}

export function migrateDocument(d: Rec): Rec {
  if (d.format) return d;
  return {
    ...d,
    format: formatFromName(str(d.fileName), str(d.mimeType)),
    kind: KIND[str(d.kind)] ?? 'unknown',
    classification: { source: 'default', confidence: 'low', reason: 'Migrated from data version 1' },
    status: STATUS[str(d.status)] ?? 'uploaded',
    requiresVisualExtraction: false,
    visualRegions: [],
    excludedFromScope: false,
  };
}

export function migrateChunk(c: Rec): Rec {
  if (c.contentKind) return c;
  const heading = typeof c.heading === 'string' ? c.heading : undefined;
  return {
    ...c,
    headingPath: heading ? [heading] : [],
    contentKind: 'content',
    status: 'pending',
    coverage: 'pending',
    conceptIds: [],
    warnings: [],
    parserVersion: '1.0.0',
    chunkingVersion: '1.0.0',
    updatedAt: str(c.createdAt),
  };
}

const SCOPE: Record<string, string> = {
  confirmed: 'EXPLICITLY_EXAMINABLE',
  likely: 'LIKELY_RELEVANT',
  uncertain: 'UNKNOWN',
  excluded: 'EXPLICITLY_EXCLUDED',
};

export function migrateConcept(c: Rec): Rec {
  if (c.normalizedTitle) return c;
  const { scope, assessmentTypes, requiredVisuals, ...rest } = c;
  const title = str(c.title, 'Concept');
  return {
    ...rest,
    normalizedTitle: normalizeTitle(title),
    aliases: [],
    topic: '',
    plainSummary: '',
    keyTerms: [],
    formulas: [],
    examples: [],
    prerequisiteCandidates: [],
    relatedCandidates: [],
    examRelevance: SCOPE[str(scope)] ?? 'UNKNOWN',
    examRelevanceEvidence: ['Migrated from data version 1'],
    complexity: 2,
    assessmentFormats: arr(c.assessmentFormats ?? assessmentTypes),
    requiresVisuals: Boolean(c.requiresVisuals ?? requiredVisuals),
    mechanismTags: [],
    conflicts: [],
    reviewStatus: 'unreviewed',
    origin: c.isSynthetic ? 'synthetic' : 'extracted',
    studentEditedFields: [],
    mergedFromIds: [],
    priorityReason: str(c.priorityReason),
    extractionWarnings: strings(c.extractionWarnings),
  };
}

export function migrateDependency(d: Rec): Rec {
  if (d.status) return d;
  return { ...d, origin: 'ai', status: 'active', evidence: 'Migrated from data version 1', confidence: 'medium', updatedAt: str(d.createdAt) };
}

export function migrateExam(e: Rec): Rec {
  return Array.isArray(e.formats) ? e : { ...e, formats: [] };
}

export function migrateAvailability(w: Rec): Rec {
  return w.kind ? w : { ...w, kind: 'one_off' };
}

const JOB_STATUS: Record<string, string> = { queued: 'cancelled', running: 'cancelled', succeeded: 'succeeded', failed: 'failed', cancelled: 'cancelled' };

/** Phase 01 never created jobs; any v1 job is preserved but marked inactive. */
export function migrateJob(j: Rec): Rec {
  if (j.type) return j;
  const { operation: _op, inputHash: _hash, result: _result, ...rest } = j;
  return {
    ...rest,
    type: 'document.process',
    stage: 'UPLOAD',
    status: JOB_STATUS[str(j.status)] ?? 'cancelled',
    progress: { completed: 0, total: 0 },
    maxAttempts: Math.min(Math.max(Number(j.maxAttempts) || 1, 1), 10),
    cancelRequested: true,
  };
}

export function migrateUsage(u: Rec): Rec {
  return 'failedRequests' in u ? u : { ...u, failedRequests: 0, cachedResults: 0, repairs: 0, totalDurationMs: 0 };
}
