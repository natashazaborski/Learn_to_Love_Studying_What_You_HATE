import Dexie, { type EntityTable, type Transaction } from 'dexie';
import type {
  AiCacheEntry,
  AnalogyPerformance,
  ConceptCandidate,
  ConceptMergeSuggestion,
  ExamObjective,
  PersonalizationMapping,
  ProfileDraft,
  SearchIndexRecord,
  ApplicationSettings,
  AvailabilityWindow,
  Concept,
  ConceptDependency,
  Course,
  DocumentBlob,
  DocumentChunk,
  Evaluation,
  Exam,
  Flashcard,
  LearningProfile,
  LocalJob,
  MasteryEvent,
  MasteryRecord,
  ModelUsage,
  Question,
  ReviewRecord,
  SourceDocument,
  StudentResponse,
  StudyBlock,
  StudyPlan,
  StudySession,
  Workspace,
} from '@study-coach/core';

import * as v2 from './migrations/v2';

export const DB_NAME = 'study-coach';

/**
 * A schema version. `stores` follows Dexie syntax: first entry is the primary
 * key, `&` marks a unique index, `*` a multi-entry index, `[a+b]` a compound
 * index. Only indexed properties are listed; records may contain more fields.
 */
export interface Migration {
  version: number;
  stores: Record<string, string | null>;
  /**
   * Optional data upgrade. It runs inside Dexie's versionchange transaction:
   * if it throws, the whole upgrade is rolled back and the database stays at
   * the previous version with its data intact.
   */
  upgrade?: (tx: Transaction) => Promise<void> | void;
}

/**
 * Version history. Never edit a released entry: append a new version instead.
 * Dexie only needs the stores that change in later versions, but keeping the
 * full list in v1 documents the complete layout.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    stores: {
      workspaces: 'id, createdAt',
      profiles: 'id, &workspaceId',
      settings: 'workspaceId',
      courses: 'id, workspaceId, createdAt',
      documents: 'id, courseId, workspaceId, status, &[courseId+contentHash]',
      blobs: 'id, courseId, ownerId',
      chunks: 'id, courseId, documentId, contentHash',
      exams: 'id, courseId, workspaceId, scheduledAt',
      availabilityWindows: 'id, courseId, examId, startsAt',
      concepts: 'id, courseId',
      conceptDependencies: 'id, courseId, fromConceptId, toConceptId',
      studyPlans: 'id, courseId, examId, status',
      studyBlocks: 'id, courseId, planId, startsAt, status',
      studySessions: 'id, courseId, conceptId',
      questions: 'id, courseId, *conceptIds',
      responses: 'id, courseId, questionId, &idempotencyKey',
      evaluations: 'id, courseId, responseId, conceptId, &idempotencyKey',
      masteryRecords: 'id, courseId, &[courseId+conceptId]',
      masteryEvents: 'id, courseId, conceptId, occurredAt',
      flashcards: 'id, courseId, conceptId, dueAt, &[courseId+normalizedPromptHash]',
      reviewRecords: 'id, courseId, flashcardId, reviewedAt',
      analogyPerformance: 'id, courseId, &[conceptId+interestId]',
      localJobs: 'id, courseId, status, &idempotencyKey',
      modelUsage: 'id, day, &[provider+model+day+operation]',
    },
  },
  {
    // Phase 02: personal context, ingestion and knowledge graph.
    version: 2,
    stores: {
      profileDrafts: 'id, workspaceId, status',
      documents: 'id, courseId, workspaceId, status, kind, &[courseId+contentHash]',
      chunks: 'id, courseId, documentId, contentHash, [documentId+ordinal], *conceptIds',
      concepts: 'id, courseId, [courseId+normalizedTitle]',
      conceptDependencies: 'id, courseId, fromConceptId, toConceptId, &[courseId+fromConceptId+toConceptId+relation]',
      conceptCandidates: 'id, courseId, documentId, conceptId, *chunkIds',
      mergeSuggestions: 'id, courseId, status, &[courseId+pairKey]',
      examObjectives: 'id, courseId, documentId, *conceptIds',
      personalizationMappings: 'id, courseId, conceptId',
      searchIndexes: 'courseId',
      aiCache: 'key, operation, createdAt',
      localJobs: 'id, courseId, documentId, status, type, &idempotencyKey',
    },
    upgrade: async (tx) => {
      const each = async (table: string, fn: (record: Record<string, unknown>) => Record<string, unknown>) => {
        await tx.table(table).toCollection().modify((record: Record<string, unknown>, ref: { value: Record<string, unknown> }) => {
          ref.value = fn(record);
        });
      };
      await each('workspaces', (w) => ({ ...w, schemaVersion: 2 }));
      await each('profiles', v2.migrateProfile);
      await each('settings', v2.migrateSettings);
      await each('courses', v2.migrateCourse);
      await each('documents', v2.migrateDocument);
      await each('chunks', v2.migrateChunk);
      await each('concepts', v2.migrateConcept);
      await each('conceptDependencies', v2.migrateDependency);
      await each('exams', v2.migrateExam);
      await each('availabilityWindows', v2.migrateAvailability);
      await each('localJobs', v2.migrateJob);
      await each('modelUsage', v2.migrateUsage);
    },
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

/** Tables whose records belong to a course (all carry an indexed `courseId`). Used for cascading deletes. */
export const COURSE_SCOPED_TABLES = [
  'documents',
  'blobs',
  'chunks',
  'exams',
  'availabilityWindows',
  'concepts',
  'conceptDependencies',
  'studyPlans',
  'studyBlocks',
  'studySessions',
  'questions',
  'responses',
  'evaluations',
  'masteryRecords',
  'masteryEvents',
  'flashcards',
  'reviewRecords',
  'analogyPerformance',
  'localJobs',
  'conceptCandidates',
  'mergeSuggestions',
  'examObjectives',
  'personalizationMappings',
  'searchIndexes',
] as const;

export class StudyCoachDB extends Dexie {
  workspaces!: EntityTable<Workspace, 'id'>;
  profiles!: EntityTable<LearningProfile, 'id'>;
  settings!: EntityTable<ApplicationSettings, 'workspaceId'>;
  courses!: EntityTable<Course, 'id'>;
  documents!: EntityTable<SourceDocument, 'id'>;
  blobs!: EntityTable<DocumentBlob, 'id'>;
  chunks!: EntityTable<DocumentChunk, 'id'>;
  exams!: EntityTable<Exam, 'id'>;
  availabilityWindows!: EntityTable<AvailabilityWindow, 'id'>;
  concepts!: EntityTable<Concept, 'id'>;
  conceptDependencies!: EntityTable<ConceptDependency, 'id'>;
  studyPlans!: EntityTable<StudyPlan, 'id'>;
  studyBlocks!: EntityTable<StudyBlock, 'id'>;
  studySessions!: EntityTable<StudySession, 'id'>;
  questions!: EntityTable<Question, 'id'>;
  responses!: EntityTable<StudentResponse, 'id'>;
  evaluations!: EntityTable<Evaluation, 'id'>;
  masteryRecords!: EntityTable<MasteryRecord, 'id'>;
  masteryEvents!: EntityTable<MasteryEvent, 'id'>;
  flashcards!: EntityTable<Flashcard, 'id'>;
  reviewRecords!: EntityTable<ReviewRecord, 'id'>;
  analogyPerformance!: EntityTable<AnalogyPerformance, 'id'>;
  localJobs!: EntityTable<LocalJob, 'id'>;
  modelUsage!: EntityTable<ModelUsage, 'id'>;
  profileDrafts!: EntityTable<ProfileDraft, 'id'>;
  conceptCandidates!: EntityTable<ConceptCandidate, 'id'>;
  mergeSuggestions!: EntityTable<ConceptMergeSuggestion, 'id'>;
  examObjectives!: EntityTable<ExamObjective, 'id'>;
  personalizationMappings!: EntityTable<PersonalizationMapping, 'id'>;
  searchIndexes!: EntityTable<SearchIndexRecord, 'courseId'>;
  aiCache!: EntityTable<AiCacheEntry, 'key'>;

  /** Highest schema version this build of the app understands. */
  readonly declaredVersion: number;

  constructor(name: string = DB_NAME, migrations: readonly Migration[] = MIGRATIONS) {
    super(name);
    this.declaredVersion = Math.max(...migrations.map((migration) => migration.version));
    for (const migration of migrations) {
      const version = this.version(migration.version).stores(migration.stores);
      const upgrade = migration.upgrade;
      if (upgrade) {
        // Dexie rethrows the raw error from an upgrade; tag it so callers can tell a
        // failed migration from other open failures. Dexie still aborts and rolls back.
        version.upgrade(async (tx) => {
          try {
            await upgrade(tx);
          } catch (cause) {
            throw new MigrationError(migration.version, cause);
          }
        });
      }
    }
  }
}

export class MigrationError extends Error {
  constructor(
    readonly targetVersion: number,
    cause: unknown,
  ) {
    super(`Migration to schema version ${targetVersion} failed`, { cause });
    this.name = 'MigrationError';
  }
}

export type DatabaseOpenErrorKind =
  | 'unavailable'
  | 'newer_version'
  | 'migration_failed'
  | 'quota_exceeded'
  | 'blocked'
  | 'unknown';

export class DatabaseOpenError extends Error {
  constructor(
    readonly kind: DatabaseOpenErrorKind,
    message: string,
    readonly causeName?: string,
  ) {
    super(message);
    this.name = 'DatabaseOpenError';
  }
}

/**
 * Opens the database. On failure the existing database is left exactly as it
 * is: this function never deletes, recreates or clears anything, so a failed
 * migration cannot silently replace a workspace.
 */
export async function openDatabase(db: StudyCoachDB): Promise<StudyCoachDB> {
  if (typeof indexedDB === 'undefined') {
    throw new DatabaseOpenError(
      'unavailable',
      'This browser does not provide IndexedDB, which the app needs to store your work locally.',
    );
  }
  try {
    await db.open();
  } catch (error) {
    throw toOpenError(error);
  }
  // Dexie 4 will open a database created by a newer app version. Refuse instead,
  // so older code can never write records the newer schema does not expect.
  // (Dexie stores version N as native IndexedDB version N * 10.)
  const installedVersion = db.backendDB().version / 10;
  if (installedVersion > db.declaredVersion) {
    db.close();
    throw new DatabaseOpenError(
      'newer_version',
      'Your saved data was written by a newer version of this app. Update the app to open it; nothing has been changed.',
      'VersionError',
    );
  }
  return db;
}

function toOpenError(error: unknown): DatabaseOpenError {
  const names = errorNames(error);
  const has = (name: string) => names.includes(name);
  if (has('VersionError')) {
    return new DatabaseOpenError(
      'newer_version',
      'Your saved data was written by a newer version of this app. Update the app to open it; nothing has been changed.',
      'VersionError',
    );
  }
  if (has('MigrationError') || has('UpgradeError')) {
    return new DatabaseOpenError(
      'migration_failed',
      'Upgrading your saved data failed. Your existing data has been left untouched.',
      'UpgradeError',
    );
  }
  if (has('QuotaExceededError')) {
    return new DatabaseOpenError('quota_exceeded', 'The browser has run out of storage space for this site.', 'QuotaExceededError');
  }
  if (has('MissingAPIError') || has('InvalidStateError') || has('SecurityError')) {
    return new DatabaseOpenError(
      'unavailable',
      'The browser blocked access to local storage. Private browsing or strict privacy settings can cause this.',
      names[0],
    );
  }
  if (has('DatabaseClosedError') && names.includes('BlockedError')) {
    return new DatabaseOpenError('blocked', 'Another tab is holding an older version of the database open. Close other tabs and reload.');
  }
  return new DatabaseOpenError('unknown', 'Local storage could not be opened.', names[0]);
}

/** Collects error names through Dexie's `inner` chain and standard `cause`. */
function errorNames(error: unknown): string[] {
  const names: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const name = (current as { name?: unknown }).name;
    if (typeof name === 'string') names.push(name);
    const next = (current as { inner?: unknown; cause?: unknown }).inner ?? (current as { cause?: unknown }).cause;
    current = next;
  }
  return names;
}
