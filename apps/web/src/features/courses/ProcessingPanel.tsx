import type { LocalJob, PipelineStage, SourceDocument } from '@study-coach/core';
import { Badge, Notice } from '../../components/ui';

const STAGE_LABEL: Record<PipelineStage, string> = {
  UPLOAD: 'Uploading',
  PARSE: 'Reading the file',
  CLASSIFY: 'Identifying document type',
  CHUNK: 'Splitting into sections',
  EXTRACT_CONCEPTS: 'Extracting concepts',
  CONSOLIDATE: 'Merging duplicate concepts',
  BUILD_RELATIONSHIPS: 'Finding relationships',
  MAP_EXAM_SCOPE: 'Mapping exam scope',
  AUDIT_COVERAGE: 'Checking coverage',
  COMPLETE: 'Complete',
};

export function stageLabel(stage: PipelineStage): string {
  return STAGE_LABEL[stage];
}

/** What the processing pipeline is doing for this course, including waits and errors. */
export function ProcessingPanel({ jobs, documents }: { jobs: LocalJob[]; documents: SourceDocument[] }) {
  const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting');
  const failed = jobs.filter((j) => j.status === 'failed');
  const titleOf = (job: LocalJob) => (job.type === 'course.build_graph' ? 'Course knowledge graph' : documents.find((d) => d.id === job.documentId)?.title ?? 'Document');
  if (active.length === 0 && failed.length === 0) return null;
  const consent = active.some((j) => j.waitingReason?.startsWith('consent'));
  const rateLimited = active.some((j) => j.lastError?.code === 'RATE_LIMITED');
  const budget = active.some((j) => j.waitingReason?.includes('budget'));

  return (
    <section className="card space-y-3" aria-labelledby="processing-heading" data-testid="processing-panel">
      <h2 id="processing-heading" className="font-semibold">
        Processing {active.length > 0 ? `(${active.length} remaining)` : ''}
      </h2>
      {active.length > 0 && (
        <p className="muted">Processing runs while this app is open. If you close it, it pauses and resumes from the last completed step when you return.</p>
      )}
      {consent && <Notice tone="warn">Waiting for your approval to use the AI provider (see the notice above or Settings).</Notice>}
      {rateLimited && <Notice tone="warn">The AI provider is rate limiting requests. Processing will continue automatically; nothing already processed is lost.</Notice>}
      {budget && <Notice tone="warn">Today's local AI budget is used up. Processing continues tomorrow, or raise the budget in Settings.</Notice>}
      <ul className="space-y-2 text-sm">
        {[...active, ...failed].map((job) => (
          <li key={job.id} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{titleOf(job)}</span>
            <Badge tone={job.status === 'failed' ? 'bad' : job.status === 'waiting' ? 'warn' : 'info'}>
              {job.status === 'failed' ? 'Failed' : job.status === 'waiting' ? 'Waiting' : job.status === 'running' ? stageLabel(job.stage) : 'Queued'}
            </Badge>
            {job.progress.total > 0 && job.status !== 'failed' && (
              <span className="muted">
                {job.progress.completed}/{job.progress.total} sections
              </span>
            )}
            {(job.status === 'waiting' || job.status === 'failed') && (job.waitingReason ?? job.lastError?.message) && (
              <span className="muted">— {(job.waitingReason ?? job.lastError?.message ?? '').replace(/^consent: /, '')}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
