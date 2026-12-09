import { computeCoverageReport } from '../../learning/coverage';
import { Notice, Stat } from '../../components/ui';
import { useCourse } from './CourseLayout';

const COVERAGE_LABELS: Record<string, string> = {
  contributed: 'Contributed to concepts',
  exam_scope: 'Exam outline (scope)',
  supplementary: 'Supplementary information',
  assessment_only: 'Assessment questions or answers',
  administrative: 'Administrative or empty',
  duplicate: 'Duplicate of other material',
  needs_visual: 'Needs visual extraction',
  failed: 'Processing failed',
  excluded: 'Excluded by you',
  pending: 'Not yet accounted for',
};

export function CourseCoverage() {
  const data = useCourse();
  const report = computeCoverageReport(data);
  const docPct = report.documents.total > 0 ? Math.round((report.documents.completed / report.documents.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <Notice>
        These are four separate measurements. A course can be fully processed while you have not studied anything yet, so they are never combined into a single
        readiness score.
      </Notice>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="1. Documents processed" value={`${report.documents.completed} of ${report.documents.total}`} hint={report.documents.total ? `${docPct}% complete` : undefined} testId="coverage-documents" />
        <Stat
          label="2. Exam objectives mapped"
          value={report.examObjectives.hasOutline ? `${report.examObjectives.mapped} of ${report.examObjectives.total}` : 'No outline'}
          hint={report.examObjectives.hasOutline ? `${report.examObjectives.excluded} explicitly excluded` : 'Upload an exam outline to define scope'}
          testId="coverage-objectives"
        />
        <Stat
          label="3. Material accounted for"
          value={`${report.concepts.accountedChunks} of ${report.concepts.meaningfulChunks} sections`}
          hint={`${report.concepts.totalConcepts} concepts`}
          testId="coverage-chunks"
        />
        <Stat label="4. Mastery" value={`${report.mastery.assessedConcepts} of ${report.mastery.totalConcepts} assessed`} hint="Studying starts in a later phase" testId="coverage-mastery" />
      </div>

      <section className="card space-y-2" aria-labelledby="by-cov">
        <h2 id="by-cov" className="font-semibold">
          How every section of your material is accounted for
        </h2>
        <dl className="grid gap-1 text-sm sm:grid-cols-2" data-testid="coverage-breakdown">
          {Object.entries(report.concepts.byCoverage)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-stone-100 py-1 dark:border-stone-800">
                <dt>{COVERAGE_LABELS[k] ?? k}</dt>
                <dd className="font-medium">{n}</dd>
              </div>
            ))}
        </dl>
        {report.concepts.needingFurtherExtraction > 0 && (
          <Notice tone="warn">{report.concepts.needingFurtherExtraction} section(s) look examinable but produced no concepts. Reprocess them from the Documents tab.</Notice>
        )}
        {report.documents.requiresVisual > 0 && (
          <Notice tone="warn">
            {report.documents.requiresVisual} document(s) contain images, diagrams or scanned pages that were not analysed. They are listed, not discarded, and will be
            processed when visual extraction is added.
          </Notice>
        )}
      </section>

      <section className="card space-y-2" aria-labelledby="per-doc">
        <h2 id="per-doc" className="font-semibold">
          By document
        </h2>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="muted">
              <th className="py-1">Document</th>
              <th className="py-1">Status</th>
              <th className="py-1">Sections accounted</th>
              <th className="py-1">Visual items</th>
            </tr>
          </thead>
          <tbody>
            {report.documents.perDocument.map((d) => (
              <tr key={d.id} className="border-t border-stone-200 dark:border-stone-800">
                <td className="py-1 pr-2">{d.title}</td>
                <td className="py-1 pr-2">{d.status.replaceAll('_', ' ')}</td>
                <td className="py-1 pr-2">
                  {d.accounted} / {d.chunks}
                </td>
                <td className="py-1">{d.visualRegions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card space-y-2" aria-labelledby="unresolved">
        <h2 id="unresolved" className="font-semibold">
          Open questions
        </h2>
        <ul className="list-disc pl-5 text-sm">
          <li>{report.unresolved.sourceConflicts} source disagreement(s)</li>
          <li>{report.unresolved.pendingMergeSuggestions} possible duplicate(s) to review</li>
          <li>{report.unresolved.blockedPrerequisites} circular prerequisite(s) not used</li>
          <li>{report.unresolved.failedJobs} failed processing job(s)</li>
          {report.examObjectives.unmapped.map((o) => (
            <li key={o}>Exam objective not linked to any concept: “{o}”</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
