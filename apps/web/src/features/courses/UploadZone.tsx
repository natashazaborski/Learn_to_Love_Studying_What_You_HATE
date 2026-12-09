import { useId, useState, type DragEvent } from 'react';
import { Notice } from '../../components/ui';
import { uploadFiles, type UploadOutcome } from '../../ingestion/upload';
import { useServices } from '../../hooks/services-context';
import { useWorkspace } from '../../hooks/workspace-context';

const ACCEPT = '.pdf,.pptx,.docx,.md,.markdown,.txt,.png,.jpg,.jpeg,.webp';

/** Drag-and-drop and multi-file upload. Files are validated and stored locally first. */
export function UploadZone({ courseId }: { courseId: string }) {
  const { db } = useWorkspace();
  const { runner } = useServices();
  const id = useId();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<UploadOutcome[]>([]);

  async function handle(files: FileList | File[] | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      const inputs = await Promise.all([...files].map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
      setOutcomes(await uploadFiles(db, courseId, inputs));
      runner.wake();
    } finally {
      setBusy(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void handle(event.dataTransfer.files);
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-lg border-2 border-dashed p-6 text-center ${dragging ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40' : 'border-stone-300 dark:border-stone-700'}`}
        data-testid="upload-zone"
      >
        <p className="font-medium">Drag course files here</p>
        <p className="muted mt-1">PDF, PowerPoint (.pptx), Word (.docx), Markdown, text, or images of notes. Files stay on this device.</p>
        <label htmlFor={id} className="btn-secondary mt-3 cursor-pointer">
          {busy ? 'Adding…' : 'Choose files'}
        </label>
        <input id={id} type="file" multiple accept={ACCEPT} className="sr-only" aria-label="Choose course files" onChange={(e) => void handle(e.target.files)} disabled={busy} />
      </div>
      {outcomes.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite" data-testid="upload-outcomes">
          {outcomes.map((o, i) => (
            <li key={`${o.fileName}-${i}`}>
              {o.status === 'rejected' ? (
                <Notice tone="bad">
                  <strong>{o.fileName}</strong>: {o.reason}
                </Notice>
              ) : o.status === 'duplicate' ? (
                <Notice tone="warn">
                  <strong>{o.fileName}</strong> is identical to a document already in this course, so it was not added again.
                </Notice>
              ) : (
                <span>
                  <strong>{o.fileName}</strong> added and queued for processing.
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
