import {
  ConceptDependencySchema,
  ConceptSchema,
  CourseSchema,
  DocumentBlobSchema,
  DocumentChunkSchema,
  EvaluationSchema,
  ExamSchema,
  LearningProfileSchema,
  QuestionSchema,
  SourceDocumentSchema,
  StudentResponseSchema,
} from '@study-coach/core';
import { nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { guard } from '../errors';
import { requireWorkspace } from './workspace';

export interface DemoImportResult {
  alreadyLoaded: boolean;
  /** False when a real profile already existed; it is never overwritten by demo data. */
  profileCreated: boolean;
}

/**
 * Loads the clearly labelled synthetic economics demo. Only ever called from an
 * explicit user action. Idempotent (fixed fixture ids) and atomic.
 */
export async function importSyntheticDemo(db: StudyCoachDB, workspaceId: string): Promise<DemoImportResult> {
  // Loaded lazily so the fixture text is not part of the main bundle.
  const { buildSyntheticDemo } = await import('@study-coach/fixtures');
  const demo = await buildSyntheticDemo(workspaceId);

  return guard(() =>
    db.transaction(
      'rw',
      [
        db.workspaces,
        db.settings,
        db.profiles,
        db.courses,
        db.documents,
        db.blobs,
        db.chunks,
        db.concepts,
        db.conceptDependencies,
        db.exams,
        db.questions,
        db.responses,
        db.evaluations,
      ],
      async () => {
        await requireWorkspace(db, workspaceId);
        if (await db.courses.get(demo.course.id)) return { alreadyLoaded: true, profileCreated: false };

        const existingProfile = await db.profiles.where('workspaceId').equals(workspaceId).first();
        if (!existingProfile) await db.profiles.add(LearningProfileSchema.parse(demo.profile));

        await db.courses.add(CourseSchema.parse(demo.course));
        await db.blobs.add(DocumentBlobSchema.parse(demo.blob));
        await db.documents.add(SourceDocumentSchema.parse(demo.document));
        await db.chunks.bulkAdd(demo.chunks.map((chunk) => DocumentChunkSchema.parse(chunk)));
        await db.concepts.bulkAdd(demo.concepts.map((concept) => ConceptSchema.parse(concept)));
        await db.conceptDependencies.bulkAdd(demo.dependencies.map((edge) => ConceptDependencySchema.parse(edge)));
        await db.exams.add(ExamSchema.parse(demo.exam));
        await db.questions.add(QuestionSchema.parse(demo.question));
        await db.responses.add(StudentResponseSchema.parse(demo.response));
        await db.evaluations.add(EvaluationSchema.parse(demo.evaluation));
        await db.settings.update(workspaceId, { demoDataLoadedAt: nowIso(), updatedAt: nowIso() });
        return { alreadyLoaded: false, profileCreated: !existingProfile };
      },
    ),
  );
}
