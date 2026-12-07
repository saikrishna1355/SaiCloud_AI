export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isDuplicateUpload(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (error.code === 'DUPLICATE_FILE' ||
      /^Exact duplicate already exists$|^An exact duplicate or active upload already exists\.$/i.test(
        error.message,
      ))
  );
}

export type Admission = 'queued' | 'resumed' | 'skipped';
export async function admitBatch<T>(
  files: Iterable<T>,
  admit: (file: T) => Promise<Admission>,
  rejected: (file: T, error: unknown, duplicate: boolean) => void,
  signal?: AbortSignal,
) {
  const summary = { queued: 0, resumed: 0, skipped: 0, failed: 0 };
  for (const file of files) {
    signal?.throwIfAborted();
    try {
      summary[await admit(file)]++;
    } catch (error) {
      if (signal?.aborted) throw error;
      const duplicate = isDuplicateUpload(error);
      summary[duplicate ? 'skipped' : 'failed']++;
      rejected(file, error, duplicate);
    }
  }
  return summary;
}
