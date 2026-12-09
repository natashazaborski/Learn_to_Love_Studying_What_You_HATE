import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { RelevanceBadge, Stat } from '../../components/ui';
import { AiConsentGate } from '../../features/AiConsentGate';
import { ProcessingPanel } from '../../features/courses/ProcessingPanel';
import { useWorkspace } from '../../hooks/workspace-context';
import { localInterestMatches } from '../../learning/personalization';
import { rankConcepts } from '../../learning/priority-view';
import { formatCountdown, formatInZone } from '../../lib/time';
import { useCourse } from './CourseLayout';

export function CourseOverview() {
  const data = useCourse();
  const { db, workspace } = useWorkspace();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id]);
  const { course, exam, documents, jobs, activeConcepts, dependencies, objectives } = data;
  const base = `/courses/${course.id}`;
  const ranked = rankConcepts(activeConcepts, dependencies, course.selfConfidence);
  const topics = new Map<string, number>();
  for (const c of activeConcepts) topics.set(c.topic || 'General', (topics.get(c.topic || 'General') ?? 0) + 1);
  const completedDocs = documents.filter((d) => d.status === 'completed').length;
  const mapped = objectives.filter((o) => o.conceptIds.length > 0).length;

  return (
    <div className="space-y-6">
      <AiConsentGate />
      {documents.length === 0 ? (
        <section className="card space-y-2">
          <h2 className="font-semibold">Next step: add your course materials</h2>
          <p className="muted">Upload lecture slides, notes, an exam outline or past assessments. The coach will organise them into concepts you can study.</p>
          <Link to={`${base}/documents`} className="btn-primary">
            Upload materials
          </Link>
        </section>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Time until exam" value={exam ? formatCountdown(exam.scheduledAt) : 'No exam date'} hint={exam ? formatInZone(exam.scheduledAt, exam.timeZone) : 'Add it under Exam & time'} testId="overview-countdown" />
        <Stat label="Concepts extracted" value={activeConcepts.length} hint="Provisional until you review them" testId="overview-concepts" />
        <Stat label="Documents processed" value={`${completedDocs} of ${documents.length}`} testId="overview-documents" />
        <Stat
          label="Exam objectives mapped"
          value={objectives.length > 0 ? `${mapped} of ${objectives.length}` : 'No outline yet'}
          hint={objectives.length > 0 ? 'Objectives linked to concepts' : 'Upload an exam outline to confirm scope'}
          testId="overview-objectives"
        />
      </div>

      <ProcessingPanel jobs={jobs} documents={documents} />

      {ranked.length > 0 && (
        <section className="card space-y-3" aria-labelledby="priority-heading">
          <h2 id="priority-heading" className="font-semibold">
            Likely to need the most attention
          </h2>
          <p className="muted">A provisional ordering from exam relevance, how many concepts build on each one, objectives and complexity. It is not a prediction of exam questions.</p>
          <ol className="space-y-2" data-testid="priority-list">
            {ranked.slice(0, 5).map(({ concept, priority }) => (
              <li key={concept.id} className="flex flex-wrap items-center gap-2">
                <Link to={`${base}/concepts/${concept.id}`} className="font-medium underline">
                  {concept.title}
                </Link>
                <RelevanceBadge relevance={concept.examRelevance} />
                <span className="muted">{priority.reasons.slice(0, 2).join(' · ')}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {topics.size > 0 && (
        <section className="card space-y-2" aria-labelledby="topics-heading">
          <h2 id="topics-heading" className="font-semibold">
            Concepts by topic
          </h2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {[...topics.entries()].sort().map(([topic, count]) => (
              <li key={topic} className="rounded bg-stone-100 px-2 py-1 dark:bg-stone-800">
                {topic} · {count}
              </li>
            ))}
          </ul>
          <Link to={`${base}/concepts`} className="text-sm underline">
            Review all concepts
          </Link>
        </section>
      )}

      {ranked.length > 0 && (
        <section className="card space-y-2" aria-labelledby="personal-heading">
          <h2 id="personal-heading" className="font-semibold">
            Connections to your interests
          </h2>
          {!profile ? (
            <p className="muted">
              <Link to="/profile" className="underline">
                Create a learning profile
              </Link>{' '}
              to see how these concepts connect to what you care about.
            </p>
          ) : (
            <ul className="space-y-1 text-sm" data-testid="personalization-previews">
              {ranked.slice(0, 3).map(({ concept }) => {
                const best = localInterestMatches(concept, profile)[0];
                const interest = best ? profile.interests.find((i) => i.id === best.interestId) : undefined;
                return (
                  <li key={concept.id}>
                    <Link to={`${base}/concepts/${concept.id}`} className="underline">
                      {concept.title}
                    </Link>{' '}
                    {interest && best && best.score > 0 ? (
                      <span>
                        ↔ {interest.name} <span className="muted">({best.reason})</span>
                      </span>
                    ) : (
                      <span className="muted">— a conventional explanation may be clearer</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="muted text-xs">Found locally without using AI. Open a concept to prepare a detailed personalized explanation.</p>
        </section>
      )}
    </div>
  );
}
