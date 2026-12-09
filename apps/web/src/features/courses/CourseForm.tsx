import { useId, useState, type FormEvent } from 'react';
import { LIMITS } from '@study-coach/core';
import { RepositoryError } from '../../db';

export interface CourseFormValues {
  title: string;
  description: string;
}

interface CourseFormProps {
  initial?: CourseFormValues;
  submitLabel: string;
  onSubmit: (values: CourseFormValues) => Promise<void>;
  onCancel?: () => void;
}

export function CourseForm({ initial, submitLabel, onSubmit, onCancel }: CourseFormProps) {
  const [values, setValues] = useState<CourseFormValues>(initial ?? { title: '', description: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const descriptionId = useId();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!values.title.trim()) nextErrors.title = 'Enter a course title.';
    if (values.title.trim().length > LIMITS.courseTitleMax) nextErrors.title = `Use ${LIMITS.courseTitleMax} characters or fewer.`;
    if (values.description.length > LIMITS.courseDescriptionMax) {
      nextErrors.description = `Use ${LIMITS.courseDescriptionMax} characters or fewer.`;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setBusy(true);
    try {
      await onSubmit({ title: values.title.trim(), description: values.description.trim() });
      if (!initial) setValues({ title: '', description: '' });
    } catch (error) {
      if (error instanceof RepositoryError && error.code === 'VALIDATION_FAILED') setErrors(error.fieldErrors);
      else setErrors({ form: error instanceof Error ? error.message : 'Saving failed.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div>
        <label htmlFor={titleId} className="field-label">
          Course title
        </label>
        <input
          id={titleId}
          name="title"
          className="field-input"
          value={values.title}
          maxLength={LIMITS.courseTitleMax}
          onChange={(event) => setValues({ ...values, title: event.target.value })}
          aria-invalid={Boolean(errors.title)}
          aria-describedby={errors.title ? `${titleId}-error` : undefined}
        />
        {errors.title && (
          <p id={`${titleId}-error`} className="field-error">
            {errors.title}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={descriptionId} className="field-label">
          Description <span className="muted font-normal">(optional)</span>
        </label>
        <textarea
          id={descriptionId}
          name="description"
          className="field-input min-h-20"
          value={values.description}
          maxLength={LIMITS.courseDescriptionMax}
          onChange={(event) => setValues({ ...values, description: event.target.value })}
          aria-invalid={Boolean(errors.description)}
        />
        {errors.description && <p className="field-error">{errors.description}</p>}
      </div>
      {errors.form && (
        <p className="field-error" role="alert">
          {errors.form}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
