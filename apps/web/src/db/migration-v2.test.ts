import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import {
  ApplicationSettingsSchema,
  ConceptDependencySchema,
  ConceptSchema,
  CourseSchema,
  DocumentChunkSchema,
  ExamSchema,
  LearningProfileSchema,
  SourceDocumentSchema,
} from '@study-coach/core';
import { MIGRATIONS, StudyCoachDB, initializeWorkspace, openDatabase } from './index';
import { uniqueDbName } from '../test/helpers';

const at = '2026-12-01T10:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Records exactly as Phase 01 (data version 1) wrote them. */
async function seedVersion1(name: string) {
  const db = new Dexie(name);
  db.version(1).stores(MIGRATIONS[0]!.stores);
  await db.open();
  await db.table('workspaces').add({ id: id(1), schemaVersion: 1, createdAt: at, updatedAt: at });
  await db.table('settings').add({
    workspaceId: id(1),
    theme: 'system',
    cloudProcessingAcknowledgedAt: null,
    persistentStorageRequestedAt: null,
    persistentStorageGranted: null,
    demoDataLoadedAt: null,
    createdAt: at,
    updatedAt: at,
  });
  await db.table('profiles').add({
    id: id(2),
    workspaceId: id(1),
    interests: [
      { id: id(3), label: 'Gymnastics', intensity: 'deep', knowledgeLevel: 'advanced', approvedExampleContexts: ['vault'], provenance: 'user', confirmed: true },
    ],
    preferences: ['Worked examples'],
    excludedTopics: ['politics'],
    goals: ['Pass ECON 101'],
    personalizationEnabled: true,
    source: 'manual',
    createdAt: at,
    updatedAt: at,
  });
  await db.table('courses').add({ id: id(10), workspaceId: id(1), title: 'Econ', description: '', isSynthetic: false, createdAt: at, updatedAt: at });
  await db.table('documents').add({
    id: id(20),
    workspaceId: id(1),
    courseId: id(10),
    title: 'Lecture',
    fileName: 'lecture.md',
    mimeType: 'text/markdown',
    sizeBytes: 10,
    contentHash: 'a'.repeat(64),
    kind: 'lecture',
    status: 'stored',
    blobId: id(21),
    extractionWarnings: [],
    isSynthetic: false,
    createdAt: at,
    updatedAt: at,
  });
  await db.table('chunks').add({ id: id(30), courseId: id(10), documentId: id(20), ordinal: 0, text: 'Inflation is…', contentHash: 'b'.repeat(64), heading: 'Inflation', tokenEstimate: 4, createdAt: at });
  await db.table('concepts').add({
    id: id(40),
    courseId: id(10),
    title: 'Inflation',
    canonicalDefinition: 'Rising prices',
    learningObjectives: ['Define inflation'],
    facts: [],
    sources: [],
    scope: 'confirmed',
    priorityReason: '',
    estimatedMinutes: 10,
    assessmentFormats: ['DEFINITION'],
    requiresVisuals: false,
    extractionWarnings: [],
    isSynthetic: false,
    createdAt: at,
    updatedAt: at,
  });
  await db.table('conceptDependencies').add({ id: id(50), courseId: id(10), fromConceptId: id(40), toConceptId: id(41), relation: 'prerequisite', createdAt: at });
  await db.table('exams').add({ id: id(60), workspaceId: id(1), courseId: id(10), title: 'Final', scheduledAt: at, timeZone: 'UTC', scopeNotes: '', status: 'upcoming', createdAt: at, updatedAt: at });
  db.close();
}

describe('data migration v1 → v2', () => {
  it('upgrades every Phase 01 record to a valid v2 record without losing data', async () => {
    const name = uniqueDbName();
    await seedVersion1(name);
    const db = await openDatabase(new StudyCoachDB(name));
    expect(db.verno).toBe(2);
    expect((await initializeWorkspace(db)).workspace).toMatchObject({ id: id(1), schemaVersion: 2 });

    const profile = LearningProfileSchema.parse(await db.profiles.get(id(2)));
    expect(profile).toMatchObject({ version: 1, approvalStatus: 'approved', personalizationExclusions: ['politics'] });
    expect(profile.interests[0]).toMatchObject({ id: id(3), name: 'Gymnastics', importance: 5, familiarity: 'advanced', examples: ['vault'], approvedForPersonalization: true, provenance: 'student_stated' });
    expect(profile.goals.map((g) => g.text)).toEqual(['Pass ECON 101']);
    expect(profile.explanationPreferences.map((g) => g.text)).toEqual(['Worked examples']);

    expect(ApplicationSettingsSchema.parse(await db.settings.get(id(1))).aiBudget.dailyTokenBudget).toBeGreaterThan(0);
    expect(CourseSchema.parse(await db.courses.get(id(10))).selfConfidence).toBeNull();
    expect(SourceDocumentSchema.parse(await db.documents.get(id(20)))).toMatchObject({ kind: 'lecture_notes', status: 'uploaded', format: 'markdown' });
    expect(DocumentChunkSchema.parse(await db.chunks.get(id(30)))).toMatchObject({ headingPath: ['Inflation'], status: 'pending', coverage: 'pending' });
    expect(ConceptSchema.parse(await db.concepts.get(id(40)))).toMatchObject({ examRelevance: 'EXPLICITLY_EXAMINABLE', normalizedTitle: 'inflation', reviewStatus: 'unreviewed' });
    expect(ConceptDependencySchema.parse(await db.conceptDependencies.get(id(50)))).toMatchObject({ status: 'active' });
    expect(ExamSchema.parse(await db.exams.get(id(60))).formats).toEqual([]);
    db.close();
  });
});
