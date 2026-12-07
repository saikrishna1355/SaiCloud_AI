'use client';
import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { UploadQueue } from './uploads';
import { UploadContext, type UploadStatus } from './upload-context';
import { stopUploadWorker } from '@/lib/uploads/background';
type Queue = { tripId: string; target: HTMLElement | null };
export function UploadProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(),
    publicPage = pathname === '/' || pathname === '/login';
  const [queues, setQueues] = useState<Queue[]>([]),
    [status, setStatus] = useState<Record<string, UploadStatus>>({}),
    [notice, setNotice] = useState('');
  const register = useCallback((tripId: string, target: HTMLElement) => {
    setQueues((old) =>
      old.some((q) => q.tripId === tripId)
        ? old.map((q) => (q.tripId === tripId ? { ...q, target } : q))
        : [...old, { tripId, target }],
    );
    return () =>
      setQueues((old) =>
        old.map((q) => (q.tripId === tripId && q.target === target ? { ...q, target: null } : q)),
      );
  }, []);
  const report = useCallback(
    (tripId: string, next: UploadStatus) =>
      setStatus((old) =>
        old[tripId]?.active === next.active && old[tripId]?.admitting === next.admitting
          ? old
          : { ...old, [tripId]: next },
      ),
    [],
  );
  const notify = useCallback((message: string) => setNotice(message), []);
  useEffect(() => {
    if (publicPage) {
      setQueues([]);
      setStatus({});
      stopUploadWorker();
    }
  }, [publicPage]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const active = queues.filter((q) => status[q.tripId]?.active || status[q.tripId]?.admitting);
  useEffect(() => {
    if (!active.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active.length]);
  return (
    <UploadContext.Provider value={{ register }}>
      {children}
      {!publicPage &&
        queues.map((q) => (
          <UploadQueue
            key={q.tripId}
            tripId={q.tripId}
            target={q.target}
            notify={notify}
            report={report}
          />
        ))}
      {!publicPage && active.length > 0 && (
        <div className="background-upload-notice" role="status">
          <span>
            {active.reduce((sum, q) => sum + (status[q.tripId]?.active || 0), 0)} files in upload
            queue. Keep this browser open.
          </span>
          <Link href={`/trips/${active[0].tripId}/upload`}>View uploads</Link>
        </div>
      )}
      {!publicPage && notice && (
        <div className="upload-toast" role="status">
          {notice}
        </div>
      )}
    </UploadContext.Provider>
  );
}
