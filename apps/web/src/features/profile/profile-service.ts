import {
  AI_BUDGETS,
  type InterviewAnswer,
  type LearningProfile,
  type OperationOutput,
  type ProfileContent,
  type ProfileItem,
  type StudentInterest,
} from '@study-coach/core';
import { EMPTY_PROFILE_CONTENT, saveDraftProposal, updateProfileDraft, type StudyCoachDB } from '../../db';
import { newId } from '../../lib/crypto';
import type { AiLike } from '../../ingestion/pipeline/types';
import type { ClientError } from '../../providers/gateway-client';

export const PROFILE_EXPORT_PROMPT = `I am creating a personal learning profile for an AI-powered study application that will teach me unfamiliar academic concepts through subjects I am genuinely passionate about.

Using only information you actually know about me from our conversations and available memory, create a detailed Markdown document containing:

1. My strongest intellectual interests and passions.
2. Subjects I voluntarily spend time researching or discussing.
3. My long-term ambitions and professional goals.
4. Projects, businesses and activities I am invested in.
5. Topics I already understand deeply.
6. Subjects that naturally capture my attention and curiosity.
7. Real-world examples and analogies that would be meaningful to me.
8. My demonstrated learning preferences.
9. Academic subjects I find difficult, uninteresting or frustrating.
10. Connections between my interests that could be used to teach unrelated academic concepts.
11. The relative strength of my interests, distinguishing deep passions from casual interests.
12. Uncertainties and information I should confirm myself.

Distinguish explicitly stated facts from your inferences. Do not invent information or claim access to conversations you cannot access.

Exclude sensitive health information, private relationship details, exact addresses, financial account information, credentials and unnecessary identifying information about other people.

Return the complete result as a Markdown file named \`personal_learning_profile.md\`.

The purpose is to help another AI teach me through relevant, meaningful examples, not to psychologically profile or manipulate me.

Ask me to review the document before sharing it.`;

export const INTERVIEW_QUESTIONS = [
  { id: 'talk-for-hours', question: 'What could you talk about for three hours without getting bored?' },
  { id: 'research', question: 'What do you voluntarily research when nobody tells you to?' },
  { id: 'accomplish', question: 'What is something you would love to accomplish in your lifetime?' },
  { id: 'fascinates', question: 'What industries, hobbies or activities fascinate you?' },
  { id: 'projects', question: 'What projects or activities are you currently invested in?' },
  { id: 'know-well', question: 'What subjects do you already understand particularly well?' },
  { id: 'struggle-to-enjoy', question: 'What subjects do you struggle to enjoy studying?' },
  { id: 'helpful-examples', question: 'What kinds of examples help complicated ideas make sense to you?' },
  { id: 'become-expert', question: 'What is something you would love to become an expert in?' },
  { id: 'anything-else', question: 'Is there anything else that would help an AI teach you effectively?' },
] as const;

/** Splits Markdown into top-level sections so the student can remove whole sections before sending. */
export function splitMarkdownSections(markdown: string): Array<{ heading: string; body: string }> {
  const sections: Array<{ heading: string; body: string }> = [];
  let current = { heading: '(introduction)', body: '' };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line);
    if (heading) {
      if (current.body.trim() || current.heading !== '(introduction)') sections.push(current);
      current = { heading: heading[1]!.trim(), body: `${line}\n` };
    } else {
      current.body += `${line}\n`;
    }
  }
  if (current.body.trim()) sections.push(current);
  return sections;
}

/**
 * Converts validated model output into profile content with stable ids.
 * Interests already in the approved profile keep their ids (so cached
 * personalization mappings stay attached); provenance is preserved.
 */
export function proposalFromNormalized(output: OperationOutput<'profile.normalize'>, existing: LearningProfile | undefined): ProfileContent {
  const byName = new Map((existing?.interests ?? []).map((i) => [i.name.toLowerCase(), i]));
  const interests: StudentInterest[] = output.interests.map((interest) => {
    const previous = byName.get(interest.name.toLowerCase());
    return {
      id: previous?.id ?? newId(),
      name: interest.name,
      description: interest.description,
      category: interest.category,
      importance: interest.importance,
      familiarity: interest.familiarity,
      vocabulary: interest.vocabulary,
      examples: interest.examples,
      relatedInterestIds: [],
      structuralThemes: interest.structuralThemes,
      approvedForPersonalization: previous?.approvedForPersonalization ?? true,
      provenance: interest.provenance,
    };
  });
  const idsByName = new Map(interests.map((i) => [i.name.toLowerCase(), i.id]));
  output.interests.forEach((interest, index) => {
    interests[index]!.relatedInterestIds = interest.relatedInterestNames
      .map((n) => idsByName.get(n.toLowerCase()))
      .filter((id): id is string => Boolean(id) && id !== interests[index]!.id)
      .slice(0, 20);
  });
  const items = (list: Array<{ text: string; provenance: 'student_stated' | 'inferred' }>): ProfileItem[] =>
    list.map((item) => ({ id: newId(), text: item.text, provenance: item.provenance }));
  return {
    summary: output.summary,
    interests,
    goals: items(output.goals),
    existingKnowledge: items(output.existingKnowledge),
    projects: output.projects.map((p) => ({ id: newId(), name: p.name, description: p.description, provenance: p.provenance })),
    explanationPreferences: items(output.explanationPreferences),
    strugglesWith: items(output.strugglesWith),
    personalizationExclusions: existing?.personalizationExclusions ?? [],
    uncertainties: output.uncertainties,
  };
}

/**
 * Offline fallback used when the student declines to send their answers to a
 * provider: each answer is kept in the student's own words, without inference.
 */
export function profileFromInterviewLocally(answers: InterviewAnswer[]): ProfileContent {
  const get = (id: string) => answers.find((a) => a.questionId === id)?.answer.trim() ?? '';
  const split = (value: string) => value.split(/[,;\n]|\band\b/).map((v) => v.trim()).filter((v) => v.length > 1);
  const interestNames = [...new Set(['talk-for-hours', 'research', 'fascinates', 'become-expert'].flatMap((id) => split(get(id))))].slice(0, 25);
  const item = (text: string): ProfileItem => ({ id: newId(), text: text.slice(0, 500), provenance: 'student_stated' });
  return {
    ...EMPTY_PROFILE_CONTENT,
    summary: '',
    interests: interestNames.map((name) => ({
      id: newId(),
      name: name.slice(0, 120),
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
    })),
    goals: get('accomplish') ? [item(get('accomplish'))] : [],
    existingKnowledge: split(get('know-well')).map(item),
    projects: split(get('projects')).map((p) => ({ id: newId(), name: p.slice(0, 120), description: '', provenance: 'student_stated' as const })),
    explanationPreferences: [get('helpful-examples'), get('anything-else')].filter(Boolean).map(item),
    strugglesWith: split(get('struggle-to-enjoy')).map(item),
  };
}

export type NormalizeResult = { ok: true; content: ProfileContent } | { ok: false; error: ClientError };

/**
 * Sends the student-approved text (or answers) to the provider for
 * normalization. The result is stored as a draft for review; nothing becomes
 * part of the profile until the student approves it.
 */
export async function normalizeDraft(db: StudyCoachDB, ai: AiLike, draftId: string, signal?: AbortSignal): Promise<NormalizeResult> {
  const draft = await db.profileDrafts.get(draftId);
  if (!draft) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Draft not found.', retryable: false } };
  const answered = (draft.interviewAnswers ?? []).filter((a) => a.answer.trim());
  const input =
    draft.source === 'interview'
      ? { source: 'interview' as const, answers: answered.map((a) => ({ question: a.question, answer: a.answer.slice(0, AI_BUDGETS.interviewAnswerMaxChars) })) }
      : { source: 'imported_markdown' as const, markdown: (draft.approvedInputMarkdown ?? '').slice(0, AI_BUDGETS.profileMarkdownMaxChars) };
  if (input.source === 'interview' && input.answers.length === 0) {
    return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Answer at least one question first.', retryable: false } };
  }
  await updateProfileDraft(db, draftId, { status: 'normalizing', error: '' });
  const result = await ai.call('profile.normalize', input, { ...(signal ? { signal } : {}), useCache: false });
  if (!result.ok) {
    await updateProfileDraft(db, draftId, { status: 'failed', error: result.error.message.slice(0, 500) });
    return { ok: false, error: result.error };
  }
  const existing = await db.profiles.where('workspaceId').equals(draft.workspaceId).first();
  const content = proposalFromNormalized(result.output, existing);
  await saveDraftProposal(db, draftId, content, {
    kind: 'model',
    provider: result.provider,
    model: result.model,
    promptVersion: result.promptVersion,
    schemaVersion: 1,
    cached: result.cached,
  });
  return { ok: true, content };
}
