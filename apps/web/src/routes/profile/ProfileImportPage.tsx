import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router';
import { AI_BUDGETS } from '@study-coach/core';
import { Notice } from '../../components/ui';
import { createProfileDraft } from '../../db';
import { PROFILE_EXPORT_PROMPT, normalizeDraft, splitMarkdownSections } from '../../features/profile/profile-service';
import { ProviderDisclosure } from '../../features/profile/ProviderDisclosure';
import { useGatewayHealth } from '../../hooks/use-gateway-health';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';
import { decodeText } from '../../ingestion/detect';
import { describeClientError } from '../../lib/error-messages';

const MAX_FILE_BYTES = 256 * 1024;

export function ProfileImportPage() {
  const { db, workspace } = useWorkspace();
  const { ai } = useServices();
  const { state: gateway } = useGatewayHealth();
  const navigate = useNavigate();
  const [markdown, setMarkdown] = useState('');
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debugOutput, setDebugOutput] = useState<{ rawOutput: string; issue: string } | null>(null);
  const controller = useRef<AbortController | null>(null);

  const sections = useMemo(() => splitMarkdownSections(markdown), [markdown]);
  const approved = sections.filter((_, i) => !removed.has(i)).map((s) => s.body).join('\n').trim();
  const tooLong = approved.length > AI_BUDGETS.profileMarkdownMaxChars;
  const live = gateway.status === 'online' && !gateway.health.mockMode;

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(PROFILE_EXPORT_PROMPT);
      setCopied(true);
    } catch {
      setCopied(false);
      setError('Copying was blocked by the browser. Select the prompt text and copy it manually.');
    }
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is larger than 256 KB. A learning profile should be much shorter.');
      return;
    }
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      setError('Upload a Markdown (.md) or text file.');
      return;
    }
    setError(null);
    setRemoved(new Set());
    setMarkdown(decodeText(new Uint8Array(await file.arrayBuffer())));
  }

  async function organize() {
    setBusy(true);
    setError(null);
    controller.current = new AbortController();
    try {
      const draft = await createProfileDraft(db, workspace.id, { source: 'imported', markdown: approved });
      const result = await normalizeDraft(db, ai, draft.id, controller.current.signal);
      if (!result.ok) {
        const friendly = describeClientError(result.error);
        setError(`${friendly.title}. ${result.error.code === 'CONSENT_REQUIRED' ? result.error.message : friendly.detail}`);
        setDebugOutput(result.error.debug ?? null);
        return;
      }
      void navigate(`/profile/review/${draft.id}`);
    } finally {
      setBusy(false);
      controller.current = null;
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">Import your context from an AI</h1>

      <section className="card space-y-3" aria-labelledby="step1">
        <h2 id="step1" className="font-semibold">
          1. Ask your AI assistant
        </h2>
        <p className="text-sm text-stone-700 dark:text-stone-300">
          If you already use ChatGPT, Claude, Gemini or another AI assistant, it may already know a lot about what interests you. Copy the prompt below into your
          existing AI, then upload the Markdown file it generates.
        </p>
        <button type="button" className="btn-primary" onClick={() => void copyPrompt()}>
          {copied ? 'Prompt copied' : 'Copy prompt'}
        </button>
        <details>
          <summary className="cursor-pointer text-sm">Show the prompt</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-stone-100 p-3 text-xs dark:bg-stone-800" data-testid="export-prompt">
            {PROFILE_EXPORT_PROMPT}
          </pre>
        </details>
      </section>

      <section className="card space-y-3" aria-labelledby="step2">
        <h2 id="step2" className="font-semibold">
          2. Upload or paste the result
        </h2>
        <label className="field-label" htmlFor="profile-file">
          Markdown file
        </label>
        <input id="profile-file" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={(e) => void onFile(e)} />
        <label className="field-label" htmlFor="profile-text">
          Or paste the Markdown
        </label>
        <textarea
          id="profile-text"
          className="field-input min-h-40 font-mono text-xs"
          value={markdown}
          onChange={(e) => {
            setMarkdown(e.target.value);
            setRemoved(new Set());
          }}
        />
      </section>

      {sections.length > 0 && (
        <section className="card space-y-3" aria-labelledby="step3">
          <h2 id="step3" className="font-semibold">
            3. Review before anything is sent
          </h2>
          <p className="muted">Untick any section you do not want to share. You can also edit the text above. Nothing has been sent yet.</p>
          <ul className="space-y-2" data-testid="profile-preview">
            {sections.map((section, index) => (
              <li key={`${index}-${section.heading}`} className="rounded border border-stone-200 p-2 dark:border-stone-700">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!removed.has(index)}
                    onChange={(e) => {
                      const next = new Set(removed);
                      if (e.target.checked) next.delete(index);
                      else next.add(index);
                      setRemoved(next);
                    }}
                  />
                  <span>
                    <span className="font-medium">{section.heading}</span>
                    <span className="mt-1 block whitespace-pre-wrap text-stone-600 dark:text-stone-400">{section.body.replace(/^#.*\n/, '').trim().slice(0, 400)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className={tooLong ? 'field-error' : 'muted'}>
            {approved.length.toLocaleString()} / {AI_BUDGETS.profileMarkdownMaxChars.toLocaleString()} characters
            {tooLong ? ' — remove some sections to stay within the free request size.' : ''}
          </p>
          <ProviderDisclosure gateway={gateway} what="The selected sections" />
          {live && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />I approve sending the selected sections to Groq
            </label>
          )}
          {error && (
            <Notice tone="bad" role="alert">
              {error}
            </Notice>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-primary" disabled={busy || !approved || tooLong || (live && !consent)} onClick={() => void organize()}>
              {busy ? 'Organizing…' : 'Organize my profile'}
            </button>
            {busy && (
              <button type="button" className="btn-secondary" onClick={() => controller.current?.abort()}>
                Cancel
              </button>
            )}
          </div>
        </section>
      )}
      {debugOutput && (
        <section className="card space-y-2 border-dashed" data-testid="debug-raw-output">
          <h2 className="font-semibold">Raw model output (debug, not validated, not saved)</h2>
          <p className="muted text-xs">Shown only because the gateway runs with GATEWAY_DEBUG_RAW_OUTPUT=true. Validation problem: {debugOutput.issue}</p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-stone-100 p-3 text-xs dark:bg-stone-800">{debugOutput.rawOutput}</pre>
        </section>
      )}
      {sections.length === 0 && error && (
        <Notice tone="bad" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}
