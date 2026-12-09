import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import type { DocumentStatus, ExamRelevance, Provenance } from './ui-types';

export function Badge({ children, tone = 'neutral', testId }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'ai'; testId?: string }) {
  const tones = {
    neutral: 'bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-200',
    good: 'bg-teal-100 text-teal-900 dark:bg-teal-900/40 dark:text-teal-200',
    warn: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
    bad: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200',
    info: 'bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200',
    ai: 'bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-200',
  } as const;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${tones[tone]}`} data-testid={testId}>
      {children}
    </span>
  );
}

const RELEVANCE: Record<ExamRelevance, { label: string; tone: 'good' | 'info' | 'neutral' | 'bad' | 'warn' }> = {
  EXPLICITLY_EXAMINABLE: { label: 'Examinable', tone: 'good' },
  LIKELY_RELEVANT: { label: 'Likely relevant', tone: 'info' },
  SUPPLEMENTARY: { label: 'Supplementary', tone: 'neutral' },
  EXPLICITLY_EXCLUDED: { label: 'Not examinable', tone: 'bad' },
  UNKNOWN: { label: 'Relevance unknown', tone: 'warn' },
};

export function RelevanceBadge({ relevance }: { relevance: ExamRelevance }) {
  const r = RELEVANCE[relevance];
  return <Badge tone={r.tone}>{r.label}</Badge>;
}

const STATUS: Record<DocumentStatus, { label: string; tone: 'good' | 'info' | 'neutral' | 'bad' | 'warn' }> = {
  uploaded: { label: 'Uploaded', tone: 'neutral' },
  parsing: { label: 'Parsing', tone: 'info' },
  parsed: { label: 'Parsed', tone: 'info' },
  awaiting_ai: { label: 'Awaiting AI processing', tone: 'info' },
  extracting_concepts: { label: 'Extracting concepts', tone: 'info' },
  partially_processed: { label: 'Partially processed', tone: 'warn' },
  completed: { label: 'Completed', tone: 'good' },
  failed: { label: 'Failed', tone: 'bad' },
  requires_visual_extraction: { label: 'Requires visual extraction', tone: 'warn' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} testId="document-status">
      {s.label}
    </Badge>
  );
}

/** Makes clear where a piece of content came from (Phase 02 §21). */
export function ProvenanceBadge({ provenance }: { provenance: Provenance }) {
  switch (provenance) {
    case 'student_stated':
      return <Badge tone="good">You said this</Badge>;
    case 'student_edited':
      return <Badge tone="good">Edited by you</Badge>;
    case 'inferred':
      return <Badge tone="ai">AI inference — check</Badge>;
    case 'synthetic':
      return <Badge tone="warn">Synthetic</Badge>;
  }
}

export function Tabs({ items }: { items: Array<{ to: string; label: string; end?: boolean }> }) {
  return (
    <nav aria-label="Course sections" className="-mx-1 overflow-x-auto">
      <ul className="flex gap-1 border-b border-stone-200 px-1 dark:border-stone-800">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.end ?? false}
              className={({ isActive }) =>
                `block whitespace-nowrap border-b-2 px-3 py-2 text-sm ${isActive ? 'border-teal-700 font-medium text-stone-900 dark:text-stone-50' : 'border-transparent text-stone-600 hover:text-stone-900 dark:text-stone-400'}`
              }
            >
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Stat({ label, value, hint, testId }: { label: string; value: ReactNode; hint?: string; testId?: string }) {
  return (
    <div className="card">
      <p className="muted">{label}</p>
      <p className="mt-1 text-xl font-semibold" data-testid={testId}>
        {value}
      </p>
      {hint && <p className="muted mt-1 text-xs">{hint}</p>}
    </div>
  );
}

export function Notice({ tone = 'info', children, role }: { tone?: 'info' | 'warn' | 'bad' | 'good'; children: ReactNode; role?: 'status' | 'alert' }) {
  const tones = {
    info: 'border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/40',
    warn: 'border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40',
    bad: 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40',
    good: 'border-teal-200 bg-teal-50 dark:border-teal-900 dark:bg-teal-950/40',
  } as const;
  return (
    <div className={`rounded-md border p-3 text-sm ${tones[tone]}`} role={role}>
      {children}
    </div>
  );
}
