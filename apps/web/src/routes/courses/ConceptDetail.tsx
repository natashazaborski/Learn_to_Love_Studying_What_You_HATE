import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { EXAM_RELEVANCE_LEVELS, MASTERY_STATE_LABELS, RELATION_TYPES, type Concept, type ExamRelevance, type PersonalizationMapping, type RelationType } from '@study-coach/core';
import { Badge, Notice, RelevanceBadge } from '../../components/ui';
import { addRelationship, editConcept, mergeConcepts, removeRelationship, setConceptReviewStatus } from '../../db';
import { AiConsentGate } from '../../features/AiConsentGate';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';
import { describeClientError } from '../../lib/error-messages';
import { generateTeachingContext, localInterestMatches, mappingStatus, type MappingStatus } from '../../learning/personalization';
import { useCourse } from './CourseLayout';

function EditForm({ concept, onDone }: { concept: Concept; onDone: () => void }) {
  const { db } = useWorkspace();
  const [title, setTitle] = useState(concept.title);
  const [definition, setDefinition] = useState(concept.canonicalDefinition);
  const [objectives, setObjectives] = useState(concept.learningObjectives.join('\n'));
  const [relevance, setRelevance] = useState<ExamRelevance | ''>(concept.examRelevanceOverride ?? '');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await editConcept(db, concept.id, {
            ...(title !== concept.title ? { title } : {}),
            ...(definition !== concept.canonicalDefinition ? { canonicalDefinition: definition } : {}),
            ...(objectives !== concept.learningObjectives.join('\n') ? { learningObjectives: objectives.split('\n').map((o) => o.trim()).filter(Boolean) } : {}),
            ...((relevance || null) !== (concept.examRelevanceOverride ?? null) ? { examRelevanceOverride: relevance || null } : {}),
          });
          onDone();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Saving failed.');
        }
      }}
    >
      <div>
        <label htmlFor="edit-title" className="field-label">
          Title
        </label>
        <input id="edit-title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label htmlFor="edit-definition" className="field-label">
          Definition
        </label>
        <textarea id="edit-definition" className="field-input min-h-24" value={definition} onChange={(e) => setDefinition(e.target.value)} />
      </div>
      <div>
        <label htmlFor="edit-objectives" className="field-label">
          Learning objectives (one per line)
        </label>
        <textarea id="edit-objectives" className="field-input min-h-24" value={objectives} onChange={(e) => setObjectives(e.target.value)} />
      </div>
      <div>
        <label htmlFor="edit-relevance" className="field-label">
          Exam relevance
        </label>
        <select id="edit-relevance" className="field-input" value={relevance} onChange={(e) => setRelevance(e.target.value as ExamRelevance | '')}>
          <option value="">Use the evidence (automatic)</option>
          {EXAM_RELEVANCE_LEVELS.map((r) => (
            <option key={r} value={r}>
              {r.replaceAll('_', ' ').toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <Notice tone="bad" role="alert">
          {error}
        </Notice>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary">
          Save changes
        </button>
        <button type="button" className="btn-secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function MappingView({ mapping, status, interestName }: { mapping: PersonalizationMapping; status: MappingStatus; interestName: (id: string) => string }) {
  const { db } = useWorkspace();
  const g = mapping.generation;
  return (
    <div className="space-y-3" data-testid="teaching-context">
      <div className="flex flex-wrap gap-2">
        {g.kind === 'model' && <Badge tone="ai">{g.provider === 'mock' ? 'Mock provider — synthetic, not AI-generated' : `AI-generated · ${g.model}`}</Badge>}
        {g.kind === 'model' && g.cached && <Badge tone="neutral">From local cache</Badge>}
        {status === 'stale' && <Badge tone="warn">Out of date: your profile or this concept changed</Badge>}
        {mapping.reviewStatus === 'approved' && <Badge tone="good">Approved by you</Badge>}
        {mapping.reviewStatus === 'rejected' && <Badge tone="bad">Rejected</Badge>}
      </div>
      {mapping.recommendation === 'conventional' && (
        <Notice>
          <strong>A conventional explanation is recommended.</strong> {mapping.recommendationReason}
        </Notice>
      )}
      {mapping.contexts.map((context, i) => (
        <article key={i} className="space-y-2 rounded border border-violet-200 p-3 text-sm dark:border-violet-900">
          <p className="muted text-xs">Through: {context.interestIds.map(interestName).join(', ')}</p>
          <p className="whitespace-pre-wrap">{context.teachingContext}</p>
          <p>
            <span className="font-medium">Academic mechanism:</span> {context.academicMechanism}
          </p>
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="py-1">Familiar</th>
                <th className="py-1">Academic term</th>
              </tr>
            </thead>
            <tbody>
              {context.correspondences.map((c) => (
                <tr key={`${c.familiar}-${c.academic}`} className="border-t border-stone-200 dark:border-stone-800">
                  <td className="py-1 pr-2">{c.familiar}</td>
                  <td className="py-1">{c.academic}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <p className="font-medium">Where the analogy breaks down</p>
            <ul className="list-disc pl-5">
              {context.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
          {context.requiredDistinction && (
            <p>
              <span className="font-medium">Remember:</span> {context.requiredDistinction}
            </p>
          )}
          {context.accuracyCheck && <p className="muted text-xs">Accuracy check: {context.accuracyCheck}</p>}
        </article>
      ))}
      {mapping.conventionalExplanation && (
        <p className="text-sm">
          <span className="font-medium">Conventional explanation:</span> {mapping.conventionalExplanation}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" onClick={() => void db.personalizationMappings.update(mapping.id, { reviewStatus: 'approved', updatedAt: new Date().toISOString() })}>
          Approve
        </button>
        <button type="button" className="btn-secondary" onClick={() => void db.personalizationMappings.update(mapping.id, { reviewStatus: 'rejected', updatedAt: new Date().toISOString() })}>
          Reject
        </button>
      </div>
    </div>
  );
}

export function ConceptDetail() {
  const { conceptId = '' } = useParams();
  const { course, concepts, activeConcepts, dependencies, documents, chunks, objectives, mastery, mappings } = useCourse();
  const { db, workspace } = useWorkspace();
  const { ai } = useServices();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id]);
  const [editing, setEditing] = useState(false);
  const [relation, setRelation] = useState<{ other: string; type: RelationType; direction: 'from' | 'to' }>({ other: '', type: 'prerequisite', direction: 'from' });
  const [mergeTarget, setMergeTarget] = useState('');
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<MappingStatus>('current');
  const controller = useRef<AbortController | null>(null);

  const concept = concepts.find((c) => c.id === conceptId);
  const mapping = mappings.filter((m) => m.conceptId === conceptId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  useEffect(() => {
    if (mapping && concept) void mappingStatus(mapping, concept, profile).then(setStatus);
  }, [mapping, concept, profile]);
  if (!concept) return <p>Concept not found. It may have been merged into another concept.</p>;

  const base = `/courses/${course.id}`;
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const docs = new Map(documents.map((d) => [d.id, d]));
  const chunkMap = new Map(chunks.map((c) => [c.id, c]));
  const edges = dependencies.filter((d) => d.status !== 'rejected' && (d.fromConceptId === concept.id || d.toConceptId === concept.id));
  const masteryState = mastery.find((m) => m.conceptId === concept.id)?.state ?? 'UNSEEN';
  const matches = localInterestMatches(concept, profile);
  const interestName = (id: string) => profile?.interests.find((i) => i.id === id)?.name ?? 'an interest';
  const conceptObjectives = objectives.filter((o) => o.conceptIds.includes(concept.id));
  const definitionFromStudent = concept.studentEditedFields.includes('canonicalDefinition');

  async function generate(regenerate: boolean) {
    setGenerating(true);
    setMessage(null);
    controller.current = new AbortController();
    const result = await generateTeachingContext(db, ai, concept!.id, { signal: controller.current.signal, regenerate });
    setGenerating(false);
    if (!result.ok) {
      const friendly = describeClientError(result.error);
      setMessage({ tone: 'bad', text: result.error.code === 'INVALID_REQUEST' || result.error.code === 'CONSENT_REQUIRED' ? result.error.message : `${friendly.title}. ${friendly.detail}` });
    }
  }

  return (
    <div className="space-y-6">
      <p>
        <Link to={`${base}/concepts`} className="text-sm underline">
          ← All concepts
        </Link>
      </p>
      <header className="space-y-2">
        <h2 className="text-2xl font-semibold" data-testid="concept-title">
          {concept.title}
        </h2>
        <div className="flex flex-wrap gap-2">
          <RelevanceBadge relevance={concept.examRelevance} />
          <Badge>{MASTERY_STATE_LABELS[masteryState]}</Badge>
          {concept.reviewStatus !== 'unreviewed' && <Badge tone={concept.reviewStatus === 'rejected' ? 'bad' : 'good'}>{concept.reviewStatus === 'edited' ? 'Edited by you' : concept.reviewStatus}</Badge>}
          {concept.origin === 'student' && <Badge tone="good">Added by you</Badge>}
          <span className="muted text-xs">
            Complexity {concept.complexity}/5 · ~{concept.estimatedMinutes} min (provisional)
          </span>
        </div>
        {concept.aliases.length > 0 && <p className="muted text-sm">Also called: {concept.aliases.join(', ')}</p>}
      </header>

      {editing ? (
        <section className="card">
          <EditForm concept={concept} onDone={() => setEditing(false)} />
        </section>
      ) : (
        <section className="card space-y-4">
          <div>
            <h3 className="font-medium">
              Definition <Badge tone={definitionFromStudent ? 'good' : 'neutral'}>{definitionFromStudent ? 'Edited by you' : 'From your course material'}</Badge>
            </h3>
            <p className="mt-1" data-testid="concept-definition">
              {concept.canonicalDefinition || <span className="muted">No definition extracted.</span>}
            </p>
          </div>
          {concept.plainSummary && concept.plainSummary !== concept.canonicalDefinition && (
            <div>
              <h3 className="font-medium">
                In plain language <Badge tone="ai">AI summary</Badge>
              </h3>
              <p className="mt-1">{concept.plainSummary}</p>
            </div>
          )}
          <div>
            <h3 className="font-medium">Learning objectives</h3>
            <ul className="mt-1 list-disc pl-5">
              {concept.learningObjectives.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </div>
          {concept.keyTerms.length > 0 && <p className="text-sm">Key terms: {concept.keyTerms.join(', ')}</p>}
          {concept.formulas.length > 0 && <p className="text-sm">Formulas: {concept.formulas.join('; ')}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
              Edit
            </button>
            {concept.reviewStatus !== 'approved' && concept.reviewStatus !== 'rejected' && (
              <button type="button" className="btn-secondary" onClick={() => void setConceptReviewStatus(db, concept.id, 'approved')}>
                Looks right
              </button>
            )}
            {concept.reviewStatus === 'rejected' ? (
              <button type="button" className="btn-secondary" onClick={() => void setConceptReviewStatus(db, concept.id, 'unreviewed')}>
                Restore
              </button>
            ) : (
              <button type="button" className="btn-secondary" onClick={() => void setConceptReviewStatus(db, concept.id, 'rejected')}>
                Remove (incorrect)
              </button>
            )}
          </div>
        </section>
      )}

      <section className="card space-y-3" aria-labelledby="sources-heading">
        <h3 id="sources-heading" className="font-medium">
          Original course material
        </h3>
        {concept.sources.length === 0 && <p className="muted">No source in your uploaded material.</p>}
        <ul className="space-y-2">
          {concept.sources.map((s, i) => {
            const doc = docs.get(s.documentId);
            const chunk = chunkMap.get(s.chunkId);
            return (
              <li key={`${s.chunkId}-${i}`} className="rounded border border-stone-200 p-2 text-sm dark:border-stone-700" data-testid="concept-source">
                <p className="muted text-xs">
                  {doc?.title ?? 'Deleted document'}
                  {s.slide ? ` · slide ${s.slide}` : s.page ? ` · page ${s.page}` : ''}
                  {chunk?.headingPath.length ? ` · ${chunk.headingPath.join(' › ')}` : ''}
                </p>
                <blockquote className="mt-1 border-l-2 border-teal-600 pl-2">{s.excerpt}</blockquote>
              </li>
            );
          })}
        </ul>
        {concept.conflicts.map((c) => (
          <Notice key={c.description} tone="warn">
            {c.description}
          </Notice>
        ))}
        {concept.extractionWarnings.length > 0 && (
          <ul className="text-xs text-amber-800 dark:text-amber-300">
            {concept.extractionWarnings.map((w) => (
              <li key={w}>⚠ {w}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-2" aria-labelledby="relevance-heading">
        <h3 id="relevance-heading" className="font-medium">
          Why this exam relevance
        </h3>
        <ul className="list-disc pl-5 text-sm">
          {concept.examRelevanceEvidence.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
        {conceptObjectives.length > 0 && <p className="muted text-xs">Linked to {conceptObjectives.length} exam outline objective(s).</p>}
        {concept.priorityReason && <p className="muted text-sm">Attention priority: {concept.priorityReason}</p>}
      </section>

      <section className="card space-y-3" aria-labelledby="rel-heading">
        <h3 id="rel-heading" className="font-medium">
          Relationships
        </h3>
        {edges.length === 0 && <p className="muted">No relationships yet.</p>}
        <ul className="space-y-1 text-sm" data-testid="relationship-list">
          {edges.map((e) => {
            const other = byId.get(e.fromConceptId === concept.id ? e.toConceptId : e.fromConceptId);
            const label =
              e.relation === 'prerequisite'
                ? e.fromConceptId === concept.id
                  ? 'is needed before'
                  : 'requires'
                : e.relation.replaceAll('_', ' ');
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {label}{' '}
                  {other ? (
                    <Link to={`${base}/concepts/${other.id}`} className="underline">
                      {other.title}
                    </Link>
                  ) : (
                    'a removed concept'
                  )}
                </span>
                {e.status === 'cycle_blocked' && <Badge tone="warn">Not used: would be circular</Badge>}
                <Badge tone={e.origin === 'student' ? 'good' : 'ai'}>{e.origin === 'student' ? 'Added by you' : e.origin === 'extraction' ? 'From the material' : e.origin === 'ai' ? 'AI inferred' : e.origin}</Badge>
                <span className="muted text-xs">{e.evidence}</span>
                <button type="button" className="btn-secondary px-2 py-0.5" onClick={() => void removeRelationship(db, e.id)} aria-label={`Remove relationship with ${other?.title ?? 'concept'}`}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!relation.other) return;
            try {
              const [from, to] = relation.direction === 'from' ? [concept.id, relation.other] : [relation.other, concept.id];
              await addRelationship(db, course.id, from, to, relation.type);
              setMessage({ tone: 'good', text: 'Relationship added.' });
            } catch (err) {
              setMessage({ tone: 'bad', text: err instanceof Error ? err.message : 'Adding failed.' });
            }
          }}
        >
          <select className="field-input mt-0 w-auto" aria-label="Direction" value={relation.direction} onChange={(e) => setRelation({ ...relation, direction: e.target.value as 'from' | 'to' })}>
            <option value="from">This concept →</option>
            <option value="to">→ This concept</option>
          </select>
          <select className="field-input mt-0 w-auto" aria-label="Relationship type" value={relation.type} onChange={(e) => setRelation({ ...relation, type: e.target.value as RelationType })}>
            {RELATION_TYPES.map((r) => (
              <option key={r} value={r}>
                {r.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
          <select className="field-input mt-0 w-auto" aria-label="Other concept" value={relation.other} onChange={(e) => setRelation({ ...relation, other: e.target.value })}>
            <option value="">Choose a concept</option>
            {activeConcepts
              .filter((c) => c.id !== concept.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
          </select>
          <button type="submit" className="btn-secondary">
            Add relationship
          </button>
        </form>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!mergeTarget) return;
            await mergeConcepts(db, mergeTarget, concept.id);
          }}
        >
          <select className="field-input mt-0 w-auto" aria-label="Merge into" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
            <option value="">Merge this duplicate into…</option>
            {activeConcepts
              .filter((c) => c.id !== concept.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
          </select>
          <button type="submit" className="btn-secondary" disabled={!mergeTarget}>
            Merge
          </button>
        </form>
        {message && (
          <Notice tone={message.tone} role="status">
            {message.text}
          </Notice>
        )}
      </section>

      <section className="card space-y-3" aria-labelledby="personal-heading">
        <h3 id="personal-heading" className="font-medium">
          Personalized teaching context
        </h3>
        <AiConsentGate />
        {!profile ? (
          <p className="muted">
            <Link to="/profile" className="underline">
              Create a learning profile
            </Link>{' '}
            first.
          </p>
        ) : matches.length === 0 ? (
          <p className="muted">No approved interests to connect with.</p>
        ) : (
          <p className="text-sm">
            Closest interests (found locally):{' '}
            {matches
              .slice(0, 3)
              .map((m) => `${interestName(m.interestId)} (${m.reason.toLowerCase()})`)
              .join('; ')}
          </p>
        )}
        {mapping ? <MappingView mapping={mapping} status={status} interestName={interestName} /> : null}
        {profile && matches.length > 0 && (
          <div className="flex gap-2">
            <button type="button" className="btn-primary" disabled={generating} onClick={() => void generate(Boolean(mapping))}>
              {generating ? 'Preparing…' : mapping ? 'Regenerate' : 'Preview a personalized explanation'}
            </button>
            {generating && (
              <button type="button" className="btn-secondary" onClick={() => controller.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
