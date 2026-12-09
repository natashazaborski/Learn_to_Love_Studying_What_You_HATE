# ingestion

Local course-material parsing (PDF via PDF.js in a worker, Markdown/text), file validation, SHA-256 deduplication and chunking with preserved page references. **Phase 02.** Persists through `db/repositories/document.ts`; never sends files anywhere without consent.
