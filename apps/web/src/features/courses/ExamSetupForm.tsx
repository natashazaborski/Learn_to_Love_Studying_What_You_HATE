import { useState, type FormEvent } from 'react';
import { EXAM_FORMATS, type AvailabilityWindow, type Exam, type ExamFormat } from '@study-coach/core';
import { Notice } from '../../components/ui';
import { createExam, replaceAvailability, updateExam, weeklyStudyMinutes, type AvailabilityInput } from '../../db';
import { useWorkspace } from '../../hooks/workspace-context';
import { DAYS, browserTimeZone, utcIsoToZonedLocal, zonedLocalToUtcIso } from '../../lib/time';

const FORMAT_LABELS: Record<ExamFormat, string> = {
  MULTIPLE_CHOICE: 'Multiple choice',
  SHORT_ANSWER: 'Short answer',
  LONG_ANSWER: 'Long answer',
  CALCULATIONS: 'Calculations',
  DIAGRAMS: 'Diagrams',
  DEFINITIONS: 'Definitions',
  MIXED: 'Mixed format',
  UNKNOWN: 'Unknown',
};

type WindowRow = { dayOfWeek: number; startTime: string; endTime: string };

/** Exam details and weekly availability. Stores what the Phase 05 planner will need; no schedule is generated yet. */
export function ExamSetupForm({ courseId, exam, availability, onSaved }: { courseId: string; exam?: Exam; availability: AvailabilityWindow[]; onSaved?: () => void }) {
  const { db } = useWorkspace();
  const timeZoneDefault = exam?.timeZone ?? browserTimeZone();
  const [title, setTitle] = useState(exam?.title ?? 'Final exam');
  const [timeZone, setTimeZone] = useState(timeZoneDefault);
  const [when, setWhen] = useState(exam ? utcIsoToZonedLocal(exam.scheduledAt, exam.timeZone) : '');
  const [duration, setDuration] = useState(exam?.durationMinutes ? String(exam.durationMinutes) : '');
  const [target, setTarget] = useState(exam?.targetGrade ?? '');
  const [weight, setWeight] = useState(exam?.weightPercent !== undefined ? String(exam.weightPercent) : '');
  const [formats, setFormats] = useState<ExamFormat[]>(exam?.formats ?? []);
  const [windows, setWindows] = useState<WindowRow[]>(
    availability.filter((w) => w.kind === 'recurring').map((w) => (w.kind === 'recurring' ? { dayOfWeek: w.dayOfWeek, startTime: w.startTime, endTime: w.endTime } : { dayOfWeek: 1, startTime: '18:00', endTime: '20:00' })),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const weekly = weeklyStudyMinutes(windows.map((w, i) => ({ ...w, kind: 'recurring', id: String(i), courseId, examId: '', intensity: 'focused', createdAt: '', updatedAt: '' }) as AvailabilityWindow));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    let scheduledAt = '';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone });
    } catch {
      problems.push('Enter a valid time zone, for example America/Toronto.');
    }
    if (!when) problems.push('Enter the exam date and time.');
    else if (problems.length === 0) {
      scheduledAt = zonedLocalToUtcIso(when, timeZone);
      if (Date.parse(scheduledAt) < Date.now() - 86_400_000) problems.push('The exam date is in the past.');
    }
    if (duration && (!/^\d+$/.test(duration) || Number(duration) <= 0 || Number(duration) > 1440)) problems.push('Duration must be between 1 and 1440 minutes.');
    if (weight && (Number.isNaN(Number(weight)) || Number(weight) < 0 || Number(weight) > 100)) problems.push('Exam weighting must be between 0 and 100%.');
    windows.forEach((w, i) => {
      if (w.endTime <= w.startTime) problems.push(`Study window ${i + 1} must end after it starts.`);
    });
    setErrors(problems);
    if (problems.length > 0) return;

    const fields = {
      title: title.trim() || 'Exam',
      scheduledAt,
      timeZone,
      formats,
      ...(duration ? { durationMinutes: Number(duration) } : {}),
      ...(target.trim() ? { targetGrade: target.trim() } : {}),
      ...(weight ? { weightPercent: Number(weight) } : {}),
    };
    const saved = exam
      ? await updateExam(db, exam.id, {
          ...fields,
          // undefined removes a previously set optional value
          targetGrade: target.trim() || undefined,
          durationMinutes: duration ? Number(duration) : undefined,
          weightPercent: weight ? Number(weight) : undefined,
        })
      : await createExam(db, { courseId, ...fields });
    await replaceAvailability(db, saved.id, windows.map((w): AvailabilityInput => ({ kind: 'recurring', ...w })));
    setSaved(true);
    onSaved?.();
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-5" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="exam-title" className="field-label">
            Exam name
          </label>
          <input id="exam-title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exam-when" className="field-label">
            Exam date and time
          </label>
          <input id="exam-when" type="datetime-local" className="field-input" value={when} onChange={(e) => setWhen(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exam-tz" className="field-label">
            Time zone
          </label>
          <input id="exam-tz" className="field-input" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exam-duration" className="field-label">
            Duration in minutes <span className="muted font-normal">(optional)</span>
          </label>
          <input id="exam-duration" inputMode="numeric" className="field-input" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exam-target" className="field-label">
            Target grade <span className="muted font-normal">(planning preference only)</span>
          </label>
          <input id="exam-target" className="field-input" value={target} onChange={(e) => setTarget(e.target.value)} />
        </div>
        <div>
          <label htmlFor="exam-weight" className="field-label">
            Share of final grade, % <span className="muted font-normal">(optional)</span>
          </label>
          <input id="exam-weight" inputMode="decimal" className="field-input" value={weight} onChange={(e) => setWeight(e.target.value)} />
        </div>
      </div>

      <fieldset>
        <legend className="field-label">Known exam format</legend>
        <div className="mt-2 flex flex-wrap gap-3">
          {EXAM_FORMATS.map((f) => (
            <label key={f} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={formats.includes(f)} onChange={(e) => setFormats(e.target.checked ? [...formats, f] : formats.filter((x) => x !== f))} />
              {FORMAT_LABELS[f]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="field-label">Weekly study time</legend>
        <p className="muted">Add the times you can usually study. Different days can have different amounts of time.</p>
        {windows.map((w, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2" data-testid="availability-row">
            <label className="text-sm">
              <span className="sr-only">Day</span>
              <select className="field-input mt-0" value={w.dayOfWeek} onChange={(e) => setWindows(windows.map((x, j) => (j === i ? { ...x, dayOfWeek: Number(e.target.value) } : x)))} aria-label={`Day for window ${i + 1}`}>
                {DAYS.map((d, n) => (
                  <option key={d} value={n}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <input type="time" className="field-input mt-0 w-32" value={w.startTime} aria-label={`Start time for window ${i + 1}`} onChange={(e) => setWindows(windows.map((x, j) => (j === i ? { ...x, startTime: e.target.value } : x)))} />
            <span className="pb-2">to</span>
            <input type="time" className="field-input mt-0 w-32" value={w.endTime} aria-label={`End time for window ${i + 1}`} onChange={(e) => setWindows(windows.map((x, j) => (j === i ? { ...x, endTime: e.target.value } : x)))} />
            <button type="button" className="btn-secondary" onClick={() => setWindows(windows.filter((_, j) => j !== i))} aria-label={`Remove window ${i + 1}`}>
              Remove
            </button>
          </div>
        ))}
        <button type="button" className="btn-secondary" onClick={() => setWindows([...windows, { dayOfWeek: 1, startTime: '18:00', endTime: '20:00' }])}>
          Add study time
        </button>
        <p className="muted" data-testid="weekly-minutes">
          About {Math.floor(weekly / 60)} h {weekly % 60} min per week
        </p>
      </fieldset>

      {errors.length > 0 && (
        <Notice tone="bad" role="alert">
          <ul className="list-disc pl-5">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Notice>
      )}
      {saved && errors.length === 0 && <p role="status" className="muted">Exam details saved.</p>}
      <button type="submit" className="btn-primary">
        Save exam details
      </button>
    </form>
  );
}
