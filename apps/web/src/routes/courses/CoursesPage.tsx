import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Course } from '@study-coach/core';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { createCourse, deleteCourse, listCourses, updateCourse } from '../../db';
import { CourseForm } from '../../features/courses/CourseForm';
import { useWorkspace } from '../../hooks/workspace-context';
import { newId } from '../../lib/crypto';

export function CoursesPage() {
  const { db, workspace } = useWorkspace();
  const courses = useLiveQuery(() => listCourses(db, workspace.id), [db, workspace.id]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Course | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteCourse(db, pendingDelete.id);
      setNotice(`Deleted “${pendingDelete.title}”.`);
      setPendingDelete(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Deleting the course failed.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Courses</h1>
        <p className="muted mt-2">Courses are saved in this browser. Open a course to add exam details, upload materials and review its concepts.</p>
        <Link to="/courses/new" className="btn-primary mt-3">
          Guided course setup
        </Link>
      </section>

      <section className="card max-w-2xl" aria-labelledby="new-course">
        <h2 id="new-course" className="mb-4 font-semibold">
          Quick add
        </h2>
        <CourseForm
          submitLabel="Create course"
          onSubmit={async (values) => {
            // Client-generated id: a retried submission is idempotent rather than a duplicate.
            await createCourse(db, workspace.id, { id: newId(), ...values });
            setNotice(`Created “${values.title}”.`);
          }}
        />
      </section>

      <p role="status" className="muted min-h-5">
        {notice}
      </p>

      <section aria-labelledby="saved-courses">
        <h2 id="saved-courses" className="mb-3 font-semibold">
          Saved courses
        </h2>
        {courses === undefined ? (
          <p className="muted">Loading…</p>
        ) : courses.length === 0 ? (
          <p className="muted" data-testid="courses-empty">
            No courses yet. Create one above.
          </p>
        ) : (
          <ul className="space-y-3" data-testid="course-list">
            {courses.map((course) => (
              <li key={course.id} className="card" data-testid="course-item">
                {editingId === course.id ? (
                  <CourseForm
                    initial={{ title: course.title, description: course.description }}
                    submitLabel="Save changes"
                    onCancel={() => setEditingId(null)}
                    onSubmit={async (values) => {
                      await updateCourse(db, course.id, values);
                      setEditingId(null);
                      setNotice(`Saved “${values.title}”.`);
                    }}
                  />
                ) : (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="break-words font-medium" data-testid="course-title">
                        {course.title}
                        {course.isSynthetic && (
                          <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 align-middle text-xs font-normal text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                            Synthetic
                          </span>
                        )}
                      </h3>
                      {course.description && (
                        <p className="muted mt-1 whitespace-pre-line break-words" data-testid="course-description">
                          {course.description}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Link to={`/courses/${course.id}`} className="btn-primary" aria-label={`Open ${course.title}`}>
                        Open
                      </Link>
                      <button type="button" className="btn-secondary" onClick={() => setEditingId(course.id)} aria-label={`Edit ${course.title}`}>
                        Edit
                      </button>
                      <button type="button" className="btn-secondary" onClick={() => setPendingDelete(course)} aria-label={`Delete ${course.title}`}>
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this course?"
        confirmLabel="Delete course"
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
      >
        <p>
          “{pendingDelete?.title}” and everything stored for it on this device (documents, concepts, questions and progress) will be
          permanently deleted. This cannot be undone.
        </p>
      </ConfirmDialog>
    </div>
  );
}
