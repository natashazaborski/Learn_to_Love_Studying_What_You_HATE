import { useState } from 'react';
import { DOCUMENT_KINDS, type DocumentKind, type SourceDocument } from '@study-coach/core';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Badge, DocumentStatusBadge } from '../../components/ui';
import { deleteDocument, setDocumentKindByStudent, updateDocument } from '../../db';
import { AiConsentGate } from '../../features/AiConsentGate';
import { ProcessingPanel, stageLabel } from '../../features/courses/ProcessingPanel';
import { UploadZone } from '../../features/courses/UploadZone';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';
import { cancelDocument, rebuildCourseGraph, retryDocument } from '../../ingestion/upload';
import { useCourse } from './CourseLayout';

export const KIND_LABELS: Record<DocumentKind, string> = {
  exam_outline: 'Exam outline',
  lecture_slides: 'Lecture slides',
  lecture_notes: 'Lecture notes',
  textbook_reading: 'Textbook or reading',
  previous_exam: 'Previous exam',
  quiz: 'Quiz',
  assignment: 'Assignment',
  practice_assessment: 'Practice assessment',
  answer_key: 'Answer key',
  marking_rubric: 'Marking rubric',
  supplementary: 'Supplementary material',
  unknown: 'Unknown',
};

function DocumentPreview({ document }: { document: SourceDocument }) {
  const { chunks } = useCourse();
  const own = chunks.filter((c) => c.documentId === document.id).sort((a, b) => a.ordinal - b.ordinal);
  return (
    <div className="mt-3 space-y-2" data-testid="document-preview">
      {own.length === 0 && <p className="muted">No extracted text yet.</p>}
      {own.map((chunk) => (
        <article key={chunk.id} className="rounded border border-stone-200 p-2 text-sm dark:border-stone-700">
          <p className="muted text-xs">
            {chunk.slide ? `Slide ${chunk.slide}${chunk.slideEnd && chunk.slideEnd !== chunk.slide ? `–${chunk.slideEnd}` : ''}` : chunk.page ? `Page ${chunk.page}${chunk.pageEnd && chunk.pageEnd !== chunk.page ? `–${chunk.pageEnd}` : ''}` : `Section ${chunk.ordinal + 1}`}
            {chunk.headingPath.length > 0 && ` · ${chunk.headingPath.join(' › ')}`} · {chunk.coverage.replaceAll('_', ' ')}
          </p>
          {/* Extracted text is rendered as plain text: nothing from the file is ever interpreted as HTML. */}
          <p className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{chunk.text}</p>
          {chunk.warnings.map((w) => (
            <p key={w} className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              ⚠ {w}
            </p>
          ))}
        </article>
      ))}
    </div>
  );
}

export function CourseDocuments() {
  const { course, documents, jobs } = useCourse();
  const { db } = useWorkspace();
  const { runner } = useServices();
  const [preview, setPreview] = useState<string | null>(null);
  const [removing, setRemoving] = useState<SourceDocument | null>(null);

  const jobFor = (doc: SourceDocument) => jobs.find((j) => j.documentId === doc.id);

  return (
    <div className="space-y-6">
      <AiConsentGate />
      <section className="card space-y-3" aria-labelledby="upload-heading">
        <h2 id="upload-heading" className="font-semibold">
          Add course materials
        </h2>
        <UploadZone courseId={course.id} />
      </section>

      <ProcessingPanel jobs={jobs} documents={documents} />

      <section aria-labelledby="docs-heading" className="space-y-3">
        <h2 id="docs-heading" className="font-semibold">
          Documents ({documents.length})
        </h2>
        {documents.length === 0 && <p className="muted">No documents yet.</p>}
        <ul className="space-y-3" data-testid="document-list">
          {documents.map((doc) => {
            const job = jobFor(doc);
            const active = job && (job.status === 'queued' || job.status === 'running' || job.status === 'waiting');
            return (
              <li key={doc.id} className="card space-y-2" data-testid="document-item">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium" data-testid="document-title">
                      {doc.title}
                    </p>
                    <p className="muted text-xs">
                      {doc.fileName} · {(doc.sizeBytes / 1024).toFixed(0)} KB
                      {doc.pageCount ? ` · ${doc.pageCount} pages` : ''}
                      {doc.slideCount ? ` · ${doc.slideCount} slides` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <DocumentStatusBadge status={doc.status} />
                    {job?.status === 'running' && <Badge tone="info">{stageLabel(job.stage)}</Badge>}
                    {doc.requiresVisualExtraction && <Badge tone="warn">Has images or diagrams not analysed</Badge>}
                    {doc.excludedFromScope && <Badge tone="neutral">Excluded</Badge>}
                  </div>
                </div>
                {job && job.progress.total > 0 && active && (
                  <progress className="h-2 w-full" max={job.progress.total} value={job.progress.completed} aria-label={`Progress for ${doc.title}`} />
                )}
                {doc.errorMessage && <p className="field-error">{doc.errorMessage}</p>}
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <label className="flex items-center gap-2">
                    <span className="muted">Type</span>
                    <select
                      className="field-input mt-0 w-auto"
                      value={doc.kind}
                      aria-label={`Document type for ${doc.title}`}
                      onChange={async (e) => {
                        await setDocumentKindByStudent(db, doc.id, e.target.value as DocumentKind);
                        await rebuildCourseGraph(db, course.id);
                        runner.wake();
                      }}
                    >
                      {DOCUMENT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="muted text-xs">({doc.classification.source === 'student' ? 'set by you' : `${doc.classification.source}, ${doc.classification.confidence} confidence`})</span>
                </div>
                {doc.extractionWarnings.length > 0 && (
                  <ul className="text-xs text-amber-800 dark:text-amber-300">
                    {doc.extractionWarnings.map((w) => (
                      <li key={w}>⚠ {w}</li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" aria-expanded={preview === doc.id} onClick={() => setPreview(preview === doc.id ? null : doc.id)}>
                    {preview === doc.id ? 'Hide preview' : 'Preview'}
                  </button>
                  {active ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={async () => {
                        await cancelDocument(db, course.id, doc.id);
                        if (job) runner.abort(job.id);
                      }}
                    >
                      Cancel processing
                    </button>
                  ) : (
                    ['failed', 'cancelled', 'partially_processed'].includes(doc.status) && (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={async () => {
                          await retryDocument(db, course.id, doc.id);
                          runner.wake();
                        }}
                      >
                        Retry
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={async () => {
                      await updateDocument(db, doc.id, { excludedFromScope: !doc.excludedFromScope });
                      await rebuildCourseGraph(db, course.id);
                    }}
                  >
                    {doc.excludedFromScope ? 'Include in scope' : 'Exclude from scope'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setRemoving(doc)} aria-label={`Remove ${doc.title}`}>
                    Remove
                  </button>
                </div>
                {preview === doc.id && <DocumentPreview document={doc} />}
              </li>
            );
          })}
        </ul>
      </section>

      <ConfirmDialog
        open={removing !== null}
        title="Remove this document?"
        confirmLabel="Remove document"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const job = jobFor(removing);
          if (job) runner.abort(job.id);
          await deleteDocument(db, removing.id);
          setRemoving(null);
          await rebuildCourseGraph(db, course.id);
        }}
      >
        <p>
          “{removing?.title}” and the text extracted from it will be deleted from this device. Concepts found in it are kept (with a note) so your edits and progress are
          not lost.
        </p>
      </ConfirmDialog>
    </div>
  );
}
