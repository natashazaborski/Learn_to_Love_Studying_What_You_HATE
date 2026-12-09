import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router';
import type { ProfileContent } from '@study-coach/core';
import { Badge, Notice } from '../../components/ui';
import { editProfile, getActiveDraft } from '../../db';
import { ProfileEditor } from '../../features/profile/ProfileEditor';
import { useWorkspace } from '../../hooks/workspace-context';

export function ProfilePage() {
  const { db, workspace } = useWorkspace();
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id], null);
  const draft = useLiveQuery(() => getActiveDraft(db, workspace.id), [db, workspace.id]);
  const [content, setContent] = useState<ProfileContent | null>(null);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);

  if (profile === null) return <p className="muted">Loading…</p>;

  const options = (
    <div className="flex flex-wrap gap-2">
      <Link to="/profile/import" className="btn-primary">
        Import my context from an AI
      </Link>
      <Link to="/profile/interview" className="btn-secondary">
        Tell the app about myself
      </Link>
    </div>
  );

  if (!profile) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-semibold tracking-tight">Learning profile</h1>
        <p className="text-stone-700 dark:text-stone-300">You have no learning profile yet. It helps the coach explain things through what you already care about.</p>
        {draft?.status === 'ready_for_review' && (
          <Notice>
            A profile draft is waiting for your review. <Link to={`/profile/review/${draft.id}`} className="underline">Review it</Link>
          </Notice>
        )}
        {options}
      </div>
    );
  }

  const value = content ?? {
    summary: profile.summary,
    interests: profile.interests,
    goals: profile.goals,
    existingKnowledge: profile.existingKnowledge,
    projects: profile.projects,
    explanationPreferences: profile.explanationPreferences,
    strugglesWith: profile.strugglesWith,
    personalizationExclusions: profile.personalizationExclusions,
    uncertainties: profile.uncertainties,
  };

  async function save(patch: Partial<ProfileContent> & { personalizationEnabled?: boolean }) {
    try {
      await editProfile(db, workspace.id, profile!.version, patch);
      setContent(null);
      setNotice({ tone: 'good', text: 'Saved.' });
    } catch (error) {
      setNotice({ tone: 'bad', text: error instanceof Error ? error.message : 'Saving failed.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Learning profile</h1>
          <p className="muted mt-1" data-testid="profile-version">
            Version {profile.version} · approved {new Date(profile.approvedAt).toLocaleString()} · source: {profile.source}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/profile/import" className="btn-secondary">
            Re-import
          </Link>
          <Link to="/profile/interview" className="btn-secondary">
            Redo interview
          </Link>
        </div>
      </div>
      {draft?.status === 'ready_for_review' && (
        <Notice>
          A new profile draft is waiting for your review. <Link to={`/profile/review/${draft.id}`} className="underline">Review it</Link>
        </Notice>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={profile.personalizationEnabled} onChange={(e) => void save({ personalizationEnabled: e.target.checked })} />
        <span>Use my interests to personalize explanations</span>
        {!profile.personalizationEnabled && <Badge tone="warn">Personalization off</Badge>}
      </label>
      <ProfileEditor value={value} onChange={setContent} />
      {notice && (
        <Notice tone={notice.tone} role="status">
          {notice.text}
        </Notice>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={!content} onClick={() => void save(value)}>
          Save changes
        </button>
        {content && (
          <button type="button" className="btn-secondary" onClick={() => setContent(null)}>
            Undo changes
          </button>
        )}
      </div>
    </div>
  );
}
