import { Link } from 'react-router';
import type { Concept } from '@study-coach/core';
import { Badge, RelevanceBadge } from '../../components/ui';
import { rankConcepts, studyOrder } from '../../learning/priority-view';
import { useCourse } from './CourseLayout';

/**
 * Accessible knowledge-graph view: a prerequisite-ordered list plus a
 * collapsible tree of "what builds on what". Prerequisites are distinguished
 * from general relationships; blocked (circular) edges are listed separately.
 */
export function CourseGraph() {
  const { course, activeConcepts, dependencies } = useCourse();
  const base = `/courses/${course.id}`;
  const active = new Set(activeConcepts.map((c) => c.id));
  const prereqs = dependencies.filter((d) => d.relation === 'prerequisite' && d.status === 'active' && active.has(d.fromConceptId) && active.has(d.toConceptId));
  const others = dependencies.filter((d) => d.relation !== 'prerequisite' && d.status === 'active' && active.has(d.fromConceptId) && active.has(d.toConceptId));
  const blocked = dependencies.filter((d) => d.status === 'cycle_blocked');
  const byId = new Map(activeConcepts.map((c) => [c.id, c]));
  const order = studyOrder(activeConcepts, dependencies, rankConcepts(activeConcepts, dependencies, course.selfConfidence));
  const roots = activeConcepts.filter((c) => !prereqs.some((e) => e.toConceptId === c.id)).sort((a, b) => a.title.localeCompare(b.title));

  const Tree = ({ concept, seen }: { concept: Concept; seen: Set<string> }) => {
    const children = prereqs.filter((e) => e.fromConceptId === concept.id).map((e) => byId.get(e.toConceptId)!).filter(Boolean);
    const label = (
      <span>
        <Link to={`${base}/concepts/${concept.id}`} className="underline">
          {concept.title}
        </Link>{' '}
        <RelevanceBadge relevance={concept.examRelevance} />
      </span>
    );
    if (children.length === 0 || seen.has(concept.id)) return <li className="py-0.5">{label}</li>;
    const next = new Set(seen).add(concept.id);
    return (
      <li className="py-0.5">
        <details open={seen.size < 1}>
          <summary className="cursor-pointer">
            {label} <span className="muted text-xs">→ prerequisite for {children.length}</span>
          </summary>
          <ul className="ml-5 border-l border-stone-200 pl-3 dark:border-stone-700">
            {children.map((child) => (
              <Tree key={child.id} concept={child} seen={next} />
            ))}
          </ul>
        </details>
      </li>
    );
  };

  if (activeConcepts.length === 0) return <p className="muted">The knowledge graph appears once concepts have been extracted.</p>;

  return (
    <div className="space-y-6">
      <section className="card space-y-2" aria-labelledby="order-heading">
        <h2 id="order-heading" className="font-semibold">
          Suggested learning order
        </h2>
        <p className="muted">Every concept comes after its prerequisites. Within that, higher-priority concepts come first.</p>
        <ol className="list-decimal space-y-1 pl-6 text-sm" data-testid="study-order">
          {order.map((c) => (
            <li key={c.id}>
              <Link to={`${base}/concepts/${c.id}`} className="underline">
                {c.title}
              </Link>
              {prereqs.some((e) => e.toConceptId === c.id) && (
                <span className="muted">
                  {' '}
                  — requires{' '}
                  {prereqs
                    .filter((e) => e.toConceptId === c.id)
                    .map((e) => byId.get(e.fromConceptId)?.title)
                    .join(', ')}
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="card space-y-2" aria-labelledby="tree-heading">
        <h2 id="tree-heading" className="font-semibold">
          What builds on what
        </h2>
        <ul className="text-sm" data-testid="concept-tree">
          {roots.map((c) => (
            <Tree key={c.id} concept={c} seen={new Set()} />
          ))}
        </ul>
      </section>

      <section className="card space-y-2" aria-labelledby="other-heading">
        <h2 id="other-heading" className="font-semibold">
          Other relationships
        </h2>
        {others.length === 0 ? (
          <p className="muted">None found.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {others.map((e) => (
              <li key={e.id}>
                {byId.get(e.fromConceptId)?.title} <Badge>{e.relation.replaceAll('_', ' ')}</Badge> {byId.get(e.toConceptId)?.title}
              </li>
            ))}
          </ul>
        )}
      </section>

      {blocked.length > 0 && (
        <section className="card space-y-2" aria-labelledby="blocked-heading">
          <h2 id="blocked-heading" className="font-semibold">
            Prerequisites not used (they would be circular)
          </h2>
          <ul className="space-y-1 text-sm">
            {blocked.map((e) => (
              <li key={e.id}>
                {byId.get(e.fromConceptId)?.title ?? '?'} → {byId.get(e.toConceptId)?.title ?? '?'} <span className="muted">{e.evidence}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
