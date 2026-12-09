import { useState, type FormEvent } from 'react';
import { LIMITS, type LearningProfile } from '@study-coach/core';
import { RepositoryError, saveProfile } from '../../db';
import { useWorkspace } from '../../hooks/workspace-context';
import { newId } from '../../lib/crypto';

/** Minimal manual interest entry. Full import and interview arrive in the next phase. */
export function InterestsForm({ profile }: { profile: LearningProfile | undefined }) {
  const { db, workspace } = useWorkspace();
  const [text, setText] = useState(() => profile?.interests.map((interest) => interest.label).join('\n') ?? '');
  const [status, setStatus] = useState<{ kind: 'idle' | 'saved' | 'error'; message?: string }>({ kind: 'idle' });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const labels = [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))];
    if (labels.length === 0) {
      setStatus({ kind: 'error', message: 'Add at least one interest, one per line.' });
      return;
    }
    if (labels.length > LIMITS.interestsMax) {
      setStatus({ kind: 'error', message: `Add at most ${LIMITS.interestsMax} interests.` });
      return;
    }
    const existing = new Map(profile?.interests.map((interest) => [interest.label, interest]));
    try {
      await saveProfile(db, workspace.id, {
        interests: labels.map(
          (label) =>
            existing.get(label) ?? {
              id: newId(),
              label,
              intensity: 'moderate',
              knowledgeLevel: 'unknown',
              approvedExampleContexts: [],
              provenance: 'user',
              confirmed: true,
            },
        ),
        preferences: profile?.preferences ?? [],
        excludedTopics: profile?.excludedTopics ?? [],
        goals: profile?.goals ?? [],
        personalizationEnabled: profile?.personalizationEnabled ?? true,
        source: profile?.source ?? 'manual',
      });
      setStatus({ kind: 'saved', message: 'Interests saved on this device.' });
    } catch (error) {
      const message =
        error instanceof RepositoryError && error.code === 'VALIDATION_FAILED'
          ? `Each interest must be ${LIMITS.interestLabelMax} characters or fewer.`
          : error instanceof Error
            ? error.message
            : 'Saving failed.';
      setStatus({ kind: 'error', message });
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <label htmlFor="interests" className="field-label">
        What could you talk about for hours? One interest per line.
      </label>
      <textarea
        id="interests"
        className="field-input min-h-32"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={'e.g.\nArtificial intelligence\nGymnastics'}
        aria-invalid={status.kind === 'error'}
        aria-describedby="interests-help interests-status"
      />
      <p id="interests-help" className="muted">
        Optional and editable later. Personalization can be switched off at any time.
      </p>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn-primary">
          Save interests
        </button>
        <p id="interests-status" role="status" className={status.kind === 'error' ? 'field-error' : 'muted'}>
          {status.message}
        </p>
      </div>
    </form>
  );
}
