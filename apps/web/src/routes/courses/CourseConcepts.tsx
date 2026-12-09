import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { EXAM_RELEVANCE_LEVELS, type ExamRelevance } from '@study-coach/core';
import { Badge, Notice, RelevanceBadge } from '../../components/ui';
import { addStudentConcept, dismissMergeSuggestion, mergeConcepts } from '../../db';
import { useWorkspace } from '../../hooks/workspace-context';
import { useCourse } from './CourseLayout';

export function CourseConcepts() {
  const { course, concepts, activeConcepts, suggestions } = useCourse();
  const { db } = useWorkspace();
  const [query, setQuery] = useState('');
  const [relevance, setRelevance] = useState<ExamRelevance | ''>('');
  const [showRejected, setShowRejected] = useState(false);
  const [adding, setAdding] = useState({ title: '', definition: '', objective: '' });
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const base = `/courses/${course.id}`;
  const byId = new Map(concepts.map((c) => [c.id, c]));

  const list = (showRejected ? concepts : activeConcepts).filter(
    (c) =>
      (!relevance || c.examRelevance === relevance) &&
      (!query.trim() || `${c.title} ${c.aliases.join(' ')} ${c.keyTerms.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const groups = new Map<string, typeof list>();
  for (const c of list) groups.set(c.topic || 'General', [...(groups.get(c.topic || 'General') ?? []), c]);
  const pending = suggestions.filter((s) => s.status === 'pending' && byId.has(s.conceptIdA) && byId.has(s.conceptIdB));

  async function add(event: FormEvent) {
    event.preventDefault();
    try {
      await addStudentConcept(db, course.id, { title: adding.title.trim(), definition: adding.definition.trim(), learningObjectives: adding.objective.trim() ? [adding.objective.trim()] : [] });
      setAdding({ title: '', definition: '', objective: '' });
      setMessage({ tone: 'good', text: 'Concept added.' });
    } catch (e) {
      setMessage({ tone: 'bad', text: e instanceof Error ? e.message : 'Adding failed.' });
    }
  }

  return (
    <div className="space-y-6">
      {pending.length > 0 && (
        <section className="card space-y-3" aria-labelledby="dups-heading">
          <h2 id="dups-heading" className="font-semibold">
            Possible duplicates to review ({pending.length})
          </h2>
          <ul className="space-y-3">
            {pending.map((s) => {
              const a = byId.get(s.conceptIdA)!;
              const b = byId.get(s.conceptIdB)!;
              return (
                <li key={s.id} className="rounded border border-stone-200 p-3 text-sm dark:border-stone-700" data-testid="merge-suggestion">
                  <p>
                    <strong>{a.title}</strong> and <strong>{b.title}</strong> may be the same concept.
                  </p>
                  <p className="muted mt-1">{s.reason}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className="btn-secondary" onClick={() => void mergeConcepts(db, a.id, b.id)}>
                      Merge into “{a.title}”
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => void mergeConcepts(db, b.id, a.id)}>
                      Merge into “{b.title}”
                    </button>
                    <button type="button" className="btn-secondary" onClick={() => void dismissMergeSuggestion(db, s.id)}>
                      Keep separate
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="concept-search" className="field-label">
            Find a concept
          </label>
          <input id="concept-search" className="field-input" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div>
          <label htmlFor="concept-relevance" className="field-label">
            Exam relevance
          </label>
          <select id="concept-relevance" className="field-input" value={relevance} onChange={(e) => setRelevance(e.target.value as ExamRelevance | '')}>
            <option value="">All</option>
            {EXAM_RELEVANCE_LEVELS.map((r) => (
              <option key={r} value={r}>
                {r.replaceAll('_', ' ').toLowerCase()}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showRejected} onChange={(e) => setShowRejected(e.target.checked)} />
          Show removed concepts
        </label>
      </section>

      {list.length === 0 ? (
        <p className="muted">{concepts.length === 0 ? 'No concepts yet. Upload course materials to extract them.' : 'No concepts match.'}</p>
      ) : (
        <div className="space-y-4" data-testid="concept-list">
          {[...groups.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([topic, items]) => (
              <section key={topic} className="card" aria-label={topic}>
                <h2 className="font-semibold">{topic}</h2>
                <ul className="mt-2 divide-y divide-stone-200 dark:divide-stone-800">
                  {items.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="concept-item">
                      <Link to={`${base}/concepts/${c.id}`} className="font-medium underline">
                        {c.title}
                      </Link>
                      <RelevanceBadge relevance={c.examRelevance} />
                      {c.reviewStatus === 'edited' && <Badge tone="good">Edited by you</Badge>}
                      {c.reviewStatus === 'approved' && <Badge tone="good">Approved</Badge>}
                      {c.reviewStatus === 'rejected' && <Badge tone="bad">Removed</Badge>}
                      {c.conflicts.length > 0 && <Badge tone="warn">Sources disagree</Badge>}
                      {c.requiresVisuals && <Badge tone="warn">Needs a diagram</Badge>}
                      <span className="muted text-xs">{c.sources.length} source{c.sources.length === 1 ? '' : 's'}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}

      <section className="card max-w-2xl space-y-3" aria-labelledby="add-concept">
        <h2 id="add-concept" className="font-semibold">
          Add a missing concept
        </h2>
        <form className="space-y-3" onSubmit={(e) => void add(e)}>
          <div>
            <label htmlFor="new-concept-title" className="field-label">
              Title
            </label>
            <input id="new-concept-title" className="field-input" value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} />
          </div>
          <div>
            <label htmlFor="new-concept-def" className="field-label">
              Definition (from your course)
            </label>
            <textarea id="new-concept-def" className="field-input" value={adding.definition} onChange={(e) => setAdding({ ...adding, definition: e.target.value })} />
          </div>
          <div>
            <label htmlFor="new-concept-obj" className="field-label">
              Learning objective <span className="muted font-normal">(optional)</span>
            </label>
            <input id="new-concept-obj" className="field-input" value={adding.objective} onChange={(e) => setAdding({ ...adding, objective: e.target.value })} />
          </div>
          {message && (
            <Notice tone={message.tone} role="status">
              {message.text}
            </Notice>
          )}
          <button type="submit" className="btn-secondary" disabled={!adding.title.trim()}>
            Add concept
          </button>
        </form>
      </section>
    </div>
  );
}
