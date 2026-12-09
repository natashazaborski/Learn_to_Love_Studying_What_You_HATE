import { useLiveQuery } from 'dexie-react-hooks';
import { useWorkspace } from './workspace-context';

/** Live view of everything stored for one course. Updates as processing progresses. */
export function useCourseData(courseId: string) {
  const { db } = useWorkspace();
  return useLiveQuery(
    async () => {
      const course = await db.courses.get(courseId);
      if (!course) return null;
      const [exams, documents, jobs, concepts, dependencies, objectives, suggestions, chunks, mastery, mappings] = await Promise.all([
        db.exams.where('courseId').equals(courseId).sortBy('scheduledAt'),
        db.documents.where('courseId').equals(courseId).sortBy('createdAt'),
        db.localJobs.where('courseId').equals(courseId).toArray(),
        db.concepts.where('courseId').equals(courseId).toArray(),
        db.conceptDependencies.where('courseId').equals(courseId).toArray(),
        db.examObjectives.where('courseId').equals(courseId).toArray(),
        db.mergeSuggestions.where('courseId').equals(courseId).toArray(),
        db.chunks.where('courseId').equals(courseId).toArray(),
        db.masteryRecords.where('courseId').equals(courseId).toArray(),
        db.personalizationMappings.where('courseId').equals(courseId).toArray(),
      ]);
      const exam = exams.find((e) => e.status === 'upcoming') ?? exams[0];
      const availability = exam ? await db.availabilityWindows.where('examId').equals(exam.id).toArray() : [];
      return {
        course,
        exam,
        availability,
        documents,
        jobs,
        concepts,
        activeConcepts: concepts.filter((c) => c.reviewStatus !== 'rejected'),
        dependencies,
        objectives,
        suggestions,
        chunks,
        mastery,
        mappings,
      };
    },
    [db, courseId],
  );
}

export type CourseData = NonNullable<ReturnType<typeof useCourseData>>;
