type QueueItem = { id: string; status: string };
export const isFinishedUpload = (status: string) =>
  ['complete', 'skipped', 'cancelled'].includes(status);
export function recoverUploadQueue<T extends QueueItem>(saved: T[]) {
  return {
    remove: saved.filter((row) => isFinishedUpload(row.status)).map((row) => row.id),
    rows: saved
      .filter((row) => !isFinishedUpload(row.status))
      .map((row) => ({ ...row, status: row.status === 'failed' ? 'failed' : 'reselect' })),
  };
}
export function finishedUploadIds(rows: QueueItem[], admitting: boolean, active: number) {
  if (admitting || active || rows.some((row) => ['queued', 'uploading'].includes(row.status)))
    return [];
  return rows.filter((row) => isFinishedUpload(row.status)).map((row) => row.id);
}
