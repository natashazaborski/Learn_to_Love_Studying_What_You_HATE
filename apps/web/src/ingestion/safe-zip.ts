import { Unzip, UnzipInflate, type UnzipFile } from 'fflate';
import { IngestionError } from './types';

export interface ZipLimits {
  /** Maximum number of entries in the archive. */
  maxEntries: number;
  /** Maximum decompressed size of one extracted entry. */
  maxEntryBytes: number;
  /** Maximum total decompressed bytes across all extracted entries. */
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 5_000,
  maxEntryBytes: 25 * 1024 * 1024,
  maxTotalBytes: 120 * 1024 * 1024,
};

/**
 * Extracts only the wanted entries from a ZIP archive (DOCX/PPTX), counting
 * the bytes actually produced by decompression, so a "ZIP bomb" is stopped as
 * soon as it exceeds the limits regardless of what its headers claim. Nothing
 * is written to disk and entry paths are only used as map keys.
 */
export function readZipEntries(bytes: Uint8Array, wanted: (name: string) => boolean, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Map<string, Uint8Array> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new IngestionError('CORRUPTED', 'The file is not a valid Office document (not a ZIP archive).');
  const files = new Map<string, Uint8Array>();
  let entries = 0;
  let total = 0;
  let failure: IngestionError | null = null;

  const unzip = new Unzip((file: UnzipFile) => {
    if (failure) return;
    entries += 1;
    if (entries > limits.maxEntries) {
      failure = new IngestionError('ARCHIVE_LIMIT', 'The document contains too many internal files to process safely.');
      return;
    }
    if (!wanted(file.name) || files.has(file.name)) return;
    if (file.compression !== 0 && file.compression !== 8) {
      failure = new IngestionError('CORRUPTED', 'The document uses an unsupported compression method.');
      return;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (failure) return;
      if (error) {
        failure = new IngestionError('CORRUPTED', 'The document is damaged and could not be read.');
        return;
      }
      size += chunk.length;
      total += chunk.length;
      if (size > limits.maxEntryBytes || total > limits.maxTotalBytes) {
        failure = new IngestionError('ARCHIVE_LIMIT', 'The document expands to more data than can be processed safely.');
        file.terminate();
        return;
      }
      chunks.push(chunk);
      if (final) {
        const out = new Uint8Array(size);
        let offset = 0;
        for (const part of chunks) {
          out.set(part, offset);
          offset += part.length;
        }
        files.set(file.name, out);
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
  } catch {
    if (!failure) throw new IngestionError('CORRUPTED', 'The document is damaged and could not be read.');
  }
  if (failure) throw failure;
  return files;
}
