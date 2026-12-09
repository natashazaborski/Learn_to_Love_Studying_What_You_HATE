import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { ProfileContent } from '@study-coach/core';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Badge, Notice } from '../../components/ui';
import { RepositoryError, approveDraft, updateProfileDraft } from '../../db';
import { ProfileEditor } from '../../features/profile/ProfileEditor';
import { useWorkspace } from '../../hooks/workspace-context';

export function ProfileReviewPage() {
  const { draftId = '' } = useParams();
  const { db, workspace } = useWorkspace();
  const navigate = useNavigate();
  const draft = useLiveQuery(() => db.profileDrafts.get(draftId), [db, draftId]);
  const profile = useLiveQuery(() => db.profiles.where('workspaceId').equals(workspace.id).first(), [db, workspace.id]);
  const [content, setContent] = useState<ProfileContent | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (draft === undefined) return <p className="muted">Loading…</p>;
  if (!draft) return <p>That draft no longer exists.</p>;
  if (draft.status !== 'ready_for_review' || !draft.proposal) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold">Profile draft</h1>
        <p>This draft is {draft.status.replaceAll('_', ' ')}.</p>
        {draft.error && <Notice tone="bad">{draft.error}</Notice>}
        <Link to="/profile" className="btn-secondary">
          Back to profile
        </Link>
      </div>
    );
  }
  const value = content ?? draft.proposal;
  const generatedBy =
    draft.generation?.kind === 'model'
      ? draft.generation.provider === 'mock'
        ? 'Mock provider (synthetic, not AI-generated)'
        : `${draft.generation.provider} · ${draft.generation.model}`
      : 'Your answers as written (no AI)';

  async function approve(confirmOverwrite: boolean) {
    setError(null);
    try {
      await approveDraft(db, draftId, { content: value, confirmOverwrite });
      void navigate('/profile');
    } catch (e) {
      if (e instanceof RepositoryError && e.code === 'CONFIRMATION_REQUIRED') setConfirming(true);
      else setError(e instanceof Error ? e.message : 'Saving failed.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Review your learning profile</h1>
        <p className="muted mt-2">
          Nothing is saved to your profile until you approve it. Edit, remove or add anything. Items marked “AI inference” were guessed, not stated by you.
        </p>
        <p className="mt-2 text-sm">
          Organized by: <Badge tone={draft.generation?.kind === 'model' ? 'ai' : 'good'}>{generatedBy}</Badge>
        </p>
      </div>
      <ProfileEditor value={value} onChange={setContent} />
      {error && (
        <Notice tone="bad" role="alert">
          {error}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={() => void approve(false)}>
          Approve profile
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={async () => {
            await updateProfileDraft(db, draftId, { status: 'discarded' });
            void navigate('/profile');
          }}
        >
          Discard
        </button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Replace your current profile?"
        confirmLabel="Replace profile"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void approve(true);
        }}
      >
        <p>
          You already have an approved profile (version {profile?.version ?? '?'}). Approving this draft replaces it with version {(profile?.version ?? 0) + 1}. Teaching contexts
          prepared for the old version will be marked out of date.
        </p>
      </ConfirmDialog>
    </div>
  );
}
