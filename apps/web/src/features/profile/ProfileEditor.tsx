import { useId, useState } from 'react';
import { FAMILIARITY_LEVELS, INTEREST_CATEGORIES, type ProfileContent, type ProfileItem, type StudentInterest } from '@study-coach/core';
import { ProvenanceBadge } from '../../components/ui';
import { newId } from '../../lib/crypto';

const IMPORTANCE_LABELS = ['', '1 · casual', '2', '3 · moderate', '4', '5 · deep passion'];

function edited<T extends { provenance: string }>(item: T): T {
  return item.provenance === 'synthetic' ? item : { ...item, provenance: 'student_edited' };
}

function InterestEditor({ interest, onChange, onRemove }: { interest: StudentInterest; onChange: (next: StudentInterest) => void; onRemove: () => void }) {
  const id = useId();
  const set = (patch: Partial<StudentInterest>) => onChange(edited({ ...interest, ...patch }));
  return (
    <li className="rounded-md border border-stone-200 p-3 dark:border-stone-700" data-testid="interest-item">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${id}-name`} className="sr-only">
            Interest name
          </label>
          <input id={`${id}-name`} className="field-input mt-0 w-64 font-medium" value={interest.name} onChange={(e) => set({ name: e.target.value })} aria-label="Interest name" />
          <ProvenanceBadge provenance={interest.provenance} />
        </div>
        <button type="button" className="btn-secondary" onClick={onRemove} aria-label={`Remove ${interest.name}`}>
          Remove
        </button>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <label htmlFor={`${id}-desc`} className="field-label">
            Description
          </label>
          <input id={`${id}-desc`} className="field-input" value={interest.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div>
          <label htmlFor={`${id}-imp`} className="field-label">
            Importance
          </label>
          <select id={`${id}-imp`} className="field-input" value={interest.importance} onChange={(e) => set({ importance: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {IMPORTANCE_LABELS[n]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-fam`} className="field-label">
            How well you know it
          </label>
          <select id={`${id}-fam`} className="field-input" value={interest.familiarity} onChange={(e) => set({ familiarity: e.target.value as StudentInterest['familiarity'] })}>
            {FAMILIARITY_LEVELS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-cat`} className="field-label">
            Category
          </label>
          <select id={`${id}-cat`} className="field-input" value={interest.category} onChange={(e) => set({ category: e.target.value as StudentInterest['category'] })}>
            {INTEREST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-3">
          <label htmlFor={`${id}-ex`} className="field-label">
            Meaningful examples (comma-separated)
          </label>
          <input
            id={`${id}-ex`}
            className="field-input"
            value={interest.examples.join(', ')}
            onChange={(e) => set({ examples: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20) })}
          />
        </div>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={interest.approvedForPersonalization} onChange={(e) => set({ approvedForPersonalization: e.target.checked })} />
        Use this interest to personalize explanations
      </label>
    </li>
  );
}

function ItemList({ title, items, onChange, placeholder }: { title: string; items: ProfileItem[]; onChange: (items: ProfileItem[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('');
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-medium">
        {title}
      </h3>
      {items.length === 0 && <p className="muted">Nothing yet.</p>}
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li key={item.id} className="flex items-center gap-2">
            <input
              className="field-input mt-0"
              aria-label={`${title} ${index + 1}`}
              value={item.text}
              onChange={(e) => onChange(items.map((x) => (x.id === item.id ? edited({ ...x, text: e.target.value }) : x)))}
            />
            <ProvenanceBadge provenance={item.provenance} />
            <button type="button" className="btn-secondary" onClick={() => onChange(items.filter((x) => x.id !== item.id))} aria-label={`Remove ${item.text}`}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <input className="field-input mt-0" placeholder={placeholder} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`Add to ${title}`} />
        <button
          type="button"
          className="btn-secondary"
          disabled={!draft.trim()}
          onClick={() => {
            onChange([...items, { id: newId(), text: draft.trim(), provenance: 'student_stated' }]);
            setDraft('');
          }}
        >
          Add
        </button>
      </div>
    </section>
  );
}

/** Editable view of profile content. Every value is a description the student controls. */
export function ProfileEditor({ value, onChange }: { value: ProfileContent; onChange: (next: ProfileContent) => void }) {
  const [newInterest, setNewInterest] = useState('');
  const set = (patch: Partial<ProfileContent>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <label htmlFor="profile-summary" className="field-label">
          Summary used for AI requests (kept short; never the full profile)
        </label>
        <textarea id="profile-summary" className="field-input min-h-20" maxLength={1000} value={value.summary} onChange={(e) => set({ summary: e.target.value })} />
      </section>

      <section className="space-y-3" aria-labelledby="interests-heading">
        <h3 id="interests-heading" className="font-medium">
          Interests ({value.interests.length})
        </h3>
        <ul className="space-y-3">
          {value.interests.map((interest) => (
            <InterestEditor
              key={interest.id}
              interest={interest}
              onChange={(next) => set({ interests: value.interests.map((i) => (i.id === interest.id ? next : i)) })}
              onRemove={() => set({ interests: value.interests.filter((i) => i.id !== interest.id) })}
            />
          ))}
        </ul>
        <div className="flex gap-2">
          <input className="field-input mt-0" placeholder="Add an interest" value={newInterest} onChange={(e) => setNewInterest(e.target.value)} aria-label="New interest" />
          <button
            type="button"
            className="btn-secondary"
            disabled={!newInterest.trim()}
            onClick={() => {
              set({
                interests: [
                  ...value.interests,
                  {
                    id: newId(),
                    name: newInterest.trim().slice(0, 120),
                    description: '',
                    category: 'other',
                    importance: 3,
                    familiarity: 'unknown',
                    vocabulary: [],
                    examples: [],
                    relatedInterestIds: [],
                    structuralThemes: [],
                    approvedForPersonalization: true,
                    provenance: 'student_stated',
                  },
                ],
              });
              setNewInterest('');
            }}
          >
            Add interest
          </button>
        </div>
      </section>

      <ItemList title="Goals" items={value.goals} onChange={(goals) => set({ goals })} placeholder="e.g. Start a company" />
      <ItemList title="Things you already know well" items={value.existingKnowledge} onChange={(existingKnowledge) => set({ existingKnowledge })} placeholder="e.g. SaaS pricing" />
      <ItemList title="Explanations that help you" items={value.explanationPreferences} onChange={(explanationPreferences) => set({ explanationPreferences })} placeholder="e.g. Worked examples first" />
      <ItemList title="Subjects you struggle to enjoy" items={value.strugglesWith} onChange={(strugglesWith) => set({ strugglesWith })} placeholder="e.g. Macroeconomics" />

      <section className="space-y-2">
        <h3 className="font-medium">Projects and experiences</h3>
        <ul className="space-y-2">
          {value.projects.map((project) => (
            <li key={project.id} className="flex items-center gap-2">
              <input
                className="field-input mt-0"
                aria-label="Project"
                value={project.name}
                onChange={(e) => set({ projects: value.projects.map((p) => (p.id === project.id ? edited({ ...p, name: e.target.value }) : p)) })}
              />
              <ProvenanceBadge provenance={project.provenance} />
              <button type="button" className="btn-secondary" onClick={() => set({ projects: value.projects.filter((p) => p.id !== project.id) })} aria-label={`Remove ${project.name}`}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => set({ projects: [...value.projects, { id: newId(), name: 'New project', description: '', provenance: 'student_stated' }] })}
        >
          Add project
        </button>
      </section>

      <section className="space-y-2">
        <label htmlFor="exclusions" className="field-label">
          Never use these topics for personalization (comma-separated)
        </label>
        <input
          id="exclusions"
          className="field-input"
          value={value.personalizationExclusions.join(', ')}
          onChange={(e) => set({ personalizationExclusions: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30) })}
        />
      </section>

      {value.uncertainties.length > 0 && (
        <section className="space-y-1">
          <h3 className="font-medium">Things to confirm</h3>
          <ul className="list-disc pl-5 text-sm">
            {value.uncertainties.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
