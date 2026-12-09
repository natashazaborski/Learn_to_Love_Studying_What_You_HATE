# Privacy and data storage

## Where data lives

| Data | Location | Leaves the device? |
|---|---|---|
| Workspace id, learning profile, courses, documents, study records, settings | Browser IndexedDB (`study-coach` database) on this device | No. It is not synced and not uploaded. |
| Provider API keys | Gateway process environment (`.env.local` on your machine) | Only to the provider, in the `Authorization` header of AI requests |
| AI request content (future phases) | Sent from the browser to the local gateway, then to the provider | Yes. The selected excerpts needed for that request go to the configured provider. |
| Gateway logs | Gateway stdout | Metadata only (method, path, status, duration, operation, error code). Never bodies, headers or keys. |

There is **no** account, cloud database, analytics, tracking, telemetry or cookie-based identification.

## The local workspace identifier

On first visit the app generates a random UUID with `crypto.randomUUID()`. It:

- labels local records and is shown in Settings
- is **not** derived from the browser or device (no fingerprinting)
- is **not** an authentication token and cannot retrieve data from anywhere else
- is replaced by a new random id when you reset local data

## Limitations of browser storage

Please understand these before relying on the app:

- **Data can be lost.** Clearing site data or browsing history, uninstalling the browser, or using a private window removes it. Browsers may also evict site data under storage pressure.
- **Persistent storage is best-effort.** The app requests it with `navigator.storage.persist()`, and Settings shows whether it was granted. Browsers may refuse, and some only grant it after a bookmark or install.
- **No sync.** Each browser and device has a separate, independent workspace. Your phone does not see your laptop's data.
- **Same origin.** Data is tied to the exact origin you opened (for example `http://127.0.0.1:5173`). `http://localhost:5173` is a different origin with a different workspace.
- **Not encrypted by this app.** Anyone with access to your operating-system account and browser profile can read IndexedDB.
- **Quotas.** Settings shows the browser's usage estimate. If storage fills up, writes fail with a clear message and nothing already saved is deleted.
- **No backup yet.** Export and restore are planned for Phase 06. Until then, treat browser data as non-durable.

## Local-first is not offline AI

Local-first storage does **not** mean inference is private or offline. When live AI features arrive:

- The minimum context needed for a request (relevant course excerpts, the question, your answer and selected interests) will go through the local gateway to the configured provider, under that provider's terms and retention policy.
- The app will show which provider is active and ask for consent before the first live request. A typed alternative will always be available.
- Deleting local data does not delete anything a provider already received.

**Mock mode sends nothing anywhere.** The Settings connection test sends a fixed probe and synthetic content only, never your courses or profile.

## Safety controls in place

- API keys stay server-side. A CI check builds the browser bundle with a canary key and fails if it appears.
- Settings records use a strict schema, so a key cannot be persisted even by mistake.
- The gateway accepts only allow-listed operations with strictly validated, size-limited input. It is not a general AI proxy.
- The gateway binds to loopback and rejects foreign origins, cross-site requests and DNS-rebinding Host headers.
- Text is rendered through React only. `dangerouslySetInnerHTML` is banned by lint, and production builds ship a restrictive Content-Security-Policy.
- Imported and generated content is treated as untrusted data. Model output is schema-validated, and invented source references are rejected.

---

# Phase 02: what is sent to the AI provider

With a live provider configured, nothing is sent until the student explicitly allows AI processing (a notice on the course pages and a switch in Settings, which can be withdrawn at any time). In mock mode nothing leaves the computer.

| Operation | What is sent (through the local gateway) | What is never sent |
|---|---|---|
| Profile import | Only the Markdown sections the student left ticked, after a preview. Up to 12,000 characters. | The sections they removed. |
| Profile interview | The answered questions and answers. Skipped questions are not sent. | |
| Document classification | File name, up to 30 headings and about 3,000 characters of the document. | The file. |
| Concept extraction | Up to three section excerpts (about 7,000 characters) per request, the course title and up to 40 existing concept titles. | Original files, other documents, the profile. |
| Relationships, consolidation, exam scope | Concept titles and short definitions; for exam scope, the outline text. | |
| Personalized teaching context | One concept, up to three source excerpts, at most three approved interests that matched locally, and a profile summary of at most 400 characters. | The complete profile, excluded topics, raw imported Markdown. |

Original uploaded files stay in the browser's IndexedDB. Uploaded files, imported profiles and student answers are treated as untrusted data: prompts mark them as data, the model's output is validated against fixed schemas, and a model cannot change application behaviour, choose another provider, or write to storage. Instructions hidden in documents are flagged in the document preview and otherwise ignored.

The gateway holds provider credentials only in its own environment, logs request metadata only (never bodies or headers), and stores nothing. Once content has reached a provider it is subject to that provider's retention policy; deleting local data does not delete it there. Check the provider's current [data controls](https://console.groq.com/docs/your-data) before uploading material you would not want processed externally.

The student can delete a document, a course, or everything (Settings → Reset). Local usage records contain counts and model names only. The AI result cache stores model outputs derived from your material in IndexedDB; Settings → *Clear cached AI results* removes it.
