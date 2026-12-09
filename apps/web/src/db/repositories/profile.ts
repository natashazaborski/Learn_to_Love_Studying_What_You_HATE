import {
  LearningProfileSchema,
  ProfileDraftSchema,
  type GenerationProvenance,
  type InterviewAnswer,
  type LearningProfile,
  type ProfileContent,
  type ProfileDraft,
} from '@study-coach/core';
import { newId, nowIso } from '../../lib/crypto';
import type { StudyCoachDB } from '../database';
import { RepositoryError, guard } from '../errors';
import { requireWorkspace } from './workspace';

export function getProfile(db: StudyCoachDB, workspaceId: string): Promise<LearningProfile | undefined> {
  return guard(() => db.profiles.where('workspaceId').equals(workspaceId).first());
}

export const EMPTY_PROFILE_CONTENT: ProfileContent = {
  summary: '',
  interests: [],
  goals: [],
  existingKnowledge: [],
  projects: [],
  explanationPreferences: [],
  strugglesWith: [],
  personalizationExclusions: [],
  uncertainties: [],
};

export interface ApproveProfileInput {
  content: ProfileContent;
  source: LearningProfile['source'];
  rawProfileMarkdown?: string;
  personalizationEnabled?: boolean;
  /** Version the student reviewed against (0 when no profile existed). Detects concurrent changes. */
  expectedVersion: number;
  /** Required when an approved profile already exists. */
  confirmOverwrite: boolean;
}

/**
 * Saves student-approved profile content as a new profile version. An existing
 * approved profile is never overwritten without explicit confirmation, and a
 * stale review (another tab changed the profile) is rejected.
 */
export function approveProfile(db: StudyCoachDB, workspaceId: string, input: ApproveProfileInput): Promise<LearningProfile> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.profiles, async () => {
      await requireWorkspace(db, workspaceId);
      const existing = await db.profiles.where('workspaceId').equals(workspaceId).first();
      const currentVersion = existing?.version ?? 0;
      if (currentVersion !== input.expectedVersion) {
        throw new RepositoryError('CONFLICT', 'Your profile changed while you were reviewing. Reload and review again.');
      }
      if (existing && !input.confirmOverwrite) {
        throw new RepositoryError('CONFIRMATION_REQUIRED', 'Replacing your approved profile requires confirmation.');
      }
      const at = nowIso();
      const profile = LearningProfileSchema.parse({
        ...input.content,
        id: existing?.id ?? newId(),
        workspaceId,
        version: currentVersion + 1,
        approvalStatus: 'approved',
        approvedAt: at,
        personalizationEnabled: input.personalizationEnabled ?? existing?.personalizationEnabled ?? true,
        source: input.source,
        ...(input.rawProfileMarkdown !== undefined
          ? { rawProfileMarkdown: input.rawProfileMarkdown }
          : existing?.rawProfileMarkdown !== undefined
            ? { rawProfileMarkdown: existing.rawProfileMarkdown }
            : {}),
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      });
      await db.profiles.put(profile);
      return profile;
    }),
  );
}

/** Direct edits on the profile page. They are the student's own changes, so they are approved immediately. */
export function editProfile(
  db: StudyCoachDB,
  workspaceId: string,
  expectedVersion: number,
  patch: Partial<ProfileContent> & { personalizationEnabled?: boolean },
): Promise<LearningProfile> {
  return guard(() =>
    db.transaction('rw', db.profiles, async () => {
      const existing = await db.profiles.where('workspaceId').equals(workspaceId).first();
      if (!existing) throw new RepositoryError('NOT_FOUND', 'No profile exists yet.');
      if (existing.version !== expectedVersion) {
        throw new RepositoryError('CONFLICT', 'Your profile changed in another tab. Reload to see the latest version.');
      }
      const at = nowIso();
      const profile = LearningProfileSchema.parse({ ...existing, ...patch, version: existing.version + 1, approvedAt: at, updatedAt: at });
      await db.profiles.put(profile);
      return profile;
    }),
  );
}

export function deleteProfile(db: StudyCoachDB, workspaceId: string): Promise<number> {
  return guard(() => db.profiles.where('workspaceId').equals(workspaceId).delete());
}

// ----------------------------------------------------------------- drafts

export function createProfileDraft(
  db: StudyCoachDB,
  workspaceId: string,
  input: { source: ProfileDraft['source']; markdown?: string; answers?: InterviewAnswer[] },
): Promise<ProfileDraft> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.profiles, db.profileDrafts, async () => {
      await requireWorkspace(db, workspaceId);
      const existing = await db.profiles.where('workspaceId').equals(workspaceId).first();
      const at = nowIso();
      const draft = ProfileDraftSchema.parse({
        id: newId(),
        workspaceId,
        source: input.source,
        status: 'editing',
        ...(input.markdown !== undefined ? { approvedInputMarkdown: input.markdown } : {}),
        ...(input.answers ? { interviewAnswers: input.answers } : {}),
        baseProfileVersion: existing?.version ?? 0,
        createdAt: at,
        updatedAt: at,
      });
      await db.profileDrafts.add(draft);
      return draft;
    }),
  );
}

export function updateProfileDraft(
  db: StudyCoachDB,
  draftId: string,
  patch: Partial<Pick<ProfileDraft, 'status' | 'approvedInputMarkdown' | 'interviewAnswers' | 'proposal' | 'generation' | 'error'>>,
): Promise<ProfileDraft> {
  return guard(() =>
    db.transaction('rw', db.profileDrafts, async () => {
      const existing = await db.profileDrafts.get(draftId);
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Profile draft not found.');
      const merged: Record<string, unknown> = { ...existing, ...patch, updatedAt: nowIso() };
      if (patch.error === '') delete merged.error;
      const draft = ProfileDraftSchema.parse(merged);
      await db.profileDrafts.put(draft);
      return draft;
    }),
  );
}

export function saveDraftProposal(db: StudyCoachDB, draftId: string, proposal: ProfileContent, generation: GenerationProvenance): Promise<ProfileDraft> {
  return updateProfileDraft(db, draftId, { status: 'ready_for_review', proposal, generation, error: '' });
}

/** The draft currently in progress, if any (most recent that is not approved or discarded). */
export async function getActiveDraft(db: StudyCoachDB, workspaceId: string): Promise<ProfileDraft | undefined> {
  const drafts = await guard(() => db.profileDrafts.where('workspaceId').equals(workspaceId).toArray());
  return drafts
    .filter((d) => d.status !== 'approved' && d.status !== 'discarded')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/**
 * Drafts left in "normalizing" when the page closed cannot complete. Mark them
 * failed so the student can retry, rather than waiting forever.
 */
export async function recoverInterruptedDrafts(db: StudyCoachDB, workspaceId: string, olderThanMs = 120_000): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs).toISOString();
  return guard(() =>
    db.profileDrafts
      .where('workspaceId')
      .equals(workspaceId)
      .filter((d) => d.status === 'normalizing' && d.updatedAt < cutoff)
      .modify({ status: 'failed', error: 'Processing was interrupted. Try again.', updatedAt: nowIso() }),
  );
}

/** Approves a reviewed draft as the profile, atomically marking the draft approved. */
export function approveDraft(
  db: StudyCoachDB,
  draftId: string,
  input: { content: ProfileContent; confirmOverwrite: boolean; personalizationEnabled?: boolean },
): Promise<LearningProfile> {
  return guard(() =>
    db.transaction('rw', db.workspaces, db.profiles, db.profileDrafts, async () => {
      const draft = await db.profileDrafts.get(draftId);
      if (!draft) throw new RepositoryError('NOT_FOUND', 'Profile draft not found.');
      if (draft.status === 'approved' || draft.status === 'discarded') {
        throw new RepositoryError('CONFLICT', 'This draft has already been used.');
      }
      const profile = await approveProfile(db, draft.workspaceId, {
        content: input.content,
        source: draft.source,
        ...(draft.approvedInputMarkdown !== undefined ? { rawProfileMarkdown: draft.approvedInputMarkdown } : {}),
        ...(input.personalizationEnabled !== undefined ? { personalizationEnabled: input.personalizationEnabled } : {}),
        expectedVersion: draft.baseProfileVersion,
        confirmOverwrite: input.confirmOverwrite,
      });
      await db.profileDrafts.update(draftId, { status: 'approved', updatedAt: nowIso() });
      return profile;
    }),
  );
}
