import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { AI_BUDGETS } from '@study-coach/core';
import { Notice } from '../../components/ui';
import { createProfileDraft, saveDraftProposal } from '../../db';
import { INTERVIEW_QUESTIONS, normalizeDraft, profileFromInterviewLocally } from '../../features/profile/profile-service';
import { ProviderDisclosure } from '../../features/profile/ProviderDisclosure';
import { useGatewayHealth } from '../../hooks/use-gateway-health';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';
import { describeClientError } from '../../lib/error-messages';

export function ProfileInterviewPage() {
  const { db, workspace } = useWorkspace();
  const { ai } = useServices();
  const { state: gateway } = useGatewayHealth();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const done = index >= INTERVIEW_QUESTIONS.length;
  const current = INTERVIEW_QUESTIONS[Math.min(index, INTERVIEW_QUESTIONS.length - 1)]!;
  const answered = INTERVIEW_QUESTIONS.filter((q) => answers[q.id]?.trim());
  const live = gateway.status === 'online' && !gateway.health.mockMode;
  const answerList = INTERVIEW_QUESTIONS.map((q) => ({ questionId: q.id, question: q.question, answer: (answers[q.id] ?? '').trim() }));

  async function finish(useAi: boolean) {
    setBusy(true);
    setError(null);
    try {
      const draft = await createProfileDraft(db, workspace.id, { source: 'interview', answers: answerList });
      if (useAi) {
        controller.current = new AbortController();
        const result = await normalizeDraft(db, ai, draft.id, controller.current.signal);
        if (!result.ok) {
          const friendly = describeClientError(result.error);
          setError(`${friendly.title}. ${friendly.detail}`);
          return;
        }
      } else {
        await saveDraftProposal(db, draft.id, profileFromInterviewLocally(answerList), { kind: 'student' });
      }
      void navigate(`/profile/review/${draft.id}`);
    } finally {
      setBusy(false);
      controller.current = null;
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Tell the app about yourself</h1>
      <p className="muted">One question at a time. Every question is optional: skip anything you like.</p>

      {!done ? (
        <section className="card space-y-4" aria-live="polite">
          <p className="muted" data-testid="interview-progress">
            Question {index + 1} of {INTERVIEW_QUESTIONS.length}
          </p>
          <label htmlFor="interview-answer" className="block text-lg font-medium">
            {current.question}
          </label>
          <textarea
            id="interview-answer"
            key={current.id}
            className="field-input min-h-28"
            maxLength={AI_BUDGETS.interviewAnswerMaxChars}
            value={answers[current.id] ?? ''}
            onChange={(e) => setAnswers({ ...answers, [current.id]: e.target.value })}
            autoFocus
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>
              Back
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setAnswers({ ...answers, [current.id]: '' });
                setIndex(index + 1);
              }}
            >
              Skip
            </button>
            <button type="button" className="btn-primary" onClick={() => setIndex(index + 1)}>
              {index === INTERVIEW_QUESTIONS.length - 1 ? 'Finish' : 'Next'}
            </button>
          </div>
        </section>
      ) : (
        <section className="card space-y-4">
          <h2 className="font-semibold">Your answers</h2>
          {answered.length === 0 ? (
            <p className="muted">You skipped every question. Go back and answer at least one, or import a profile instead.</p>
          ) : (
            <dl className="space-y-2 text-sm">
              {answered.map((q) => (
                <div key={q.id}>
                  <dt className="font-medium">{q.question}</dt>
                  <dd className="whitespace-pre-wrap text-stone-700 dark:text-stone-300">{answers[q.id]}</dd>
                </div>
              ))}
            </dl>
          )}
          <ProviderDisclosure gateway={gateway} what="Your answers" />
          {live && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />I approve sending my answers to Groq
            </label>
          )}
          {error && (
            <Notice tone="bad" role="alert">
              {error}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setIndex(INTERVIEW_QUESTIONS.length - 1)}>
              Back
            </button>
            <button type="button" className="btn-primary" disabled={busy || answered.length === 0 || (live && !consent)} onClick={() => void finish(true)}>
              {busy ? 'Organizing…' : 'Organize with AI'}
            </button>
            <button type="button" className="btn-secondary" disabled={busy || answered.length === 0} onClick={() => void finish(false)}>
              Use my answers as written
            </button>
            {busy && (
              <button type="button" className="btn-secondary" onClick={() => controller.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
