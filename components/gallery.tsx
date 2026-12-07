'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Heart,
  Download,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Info,
  ImageIcon,
  Film,
  LayoutGrid,
  List,
  Check,
  RotateCcw,
} from 'lucide-react';
import { api } from '@/lib/uploads/client';
import { bytes } from '@/lib/utils';
import { Button } from '@/components/ui/button';
export type MediaItem = {
  _id: string;
  tripId: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  capturedAt?: string;
  width?: number;
  height?: number;
  latitude?: number;
  longitude?: number;
  thumbnailId?: string;
  previewUrl?: string;
  favourite: boolean;
  deletedAt?: string;
};
export default function Gallery({
  query = '',
  notify,
  albums = [],
}: {
  query?: string;
  notify: (s: string) => void;
  albums?: { _id: string; name: string }[];
}) {
  const [items, setItems] = useState<MediaItem[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [viewer, setViewer] = useState<number | null>(null),
    [list, setList] = useState(false),
    [columns, setColumns] = useState(4);
  const container = useRef<HTMLDivElement>(null),
    lastQuery = useRef(query);
  const load = useCallback(
    async (next?: string) => {
      setLoading(true);
      setError('');
      try {
        const result = await api<{ items: MediaItem[]; cursor: string | null }>(
          `media?${query}${next ? `&cursor=${encodeURIComponent(next)}` : ''}`,
        );
        setItems((prev) => (next ? [...prev, ...result.items] : result.items));
        setCursor(result.cursor);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [query],
  );
  useEffect(() => {
    lastQuery.current = query;
    setSelected(new Set());
    void load();
  }, [query, load]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const ro = new ResizeObserver((entries) =>
      setColumns(Math.max(1, Math.floor(entries[0].contentRect.width / 225))),
    );
    ro.observe(element);
    return () => ro.disconnect();
  }, []);
  const rowCount = Math.ceil(items.length / (list ? 1 : columns)),
    virtual = useVirtualizer({
      count: rowCount,
      getScrollElement: () => container.current,
      estimateSize: () => (list ? 76 : 240),
      overscan: 3,
    });
  async function action(mediaId: string, patch: Record<string, unknown>) {
    try {
      await api(`media/${mediaId}`, 'PATCH', patch);
      if (patch.deleted !== undefined) setItems((items) => items.filter((m) => m._id !== mediaId));
      else setItems((items) => items.map((m) => (m._id === mediaId ? { ...m, ...patch } : m)));
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function bulkDelete() {
    if (
      !confirm(
        query.includes('trash=true') ? 'Restore selected files?' : 'Move selected files to trash?',
      )
    )
      return;
    for (const mediaId of selected)
      await action(mediaId, { deleted: !query.includes('trash=true') });
    setSelected(new Set());
  }
  function queue() {
    const files = items.filter((i) => selected.has(i._id));
    localStorage.setItem('saicloud-downloads', JSON.stringify(files));
    notify(`${files.length} files added. Open Downloads to save originals.`);
  }
  return (
    <>
      <div className="gallery-toolbar">
        <span className="muted">
          {items.length} loaded {cursor && '· more available'}{' '}
          {selected.size > 0 && `· ${selected.size} selected`}
        </span>
        <div className="toolbar-actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setSelected(
                selected.size === items.length ? new Set() : new Set(items.map((i) => i._id)),
              )
            }
          >
            Select loaded
          </Button>
          {selected.size > 0 && (
            <>
              <Button variant="outline" size="sm" onClick={queue}>
                <Download size={16} />
                Download
              </Button>
              {albums.length > 0 && (
                <select
                  aria-label="Move selected to album"
                  defaultValue=""
                  onChange={async (e) => {
                    const albumId = e.target.value;
                    if (!albumId) return;
                    for (const mediaId of selected) await action(mediaId, { albumId });
                    notify('Selected photos moved to album.');
                    setSelected(new Set());
                  }}
                >
                  <option value="">Move to album�</option>
                  {albums.map((a) => (
                    <option key={a._id} value={a._id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label="Trash or restore selected"
                onClick={() => void bulkDelete()}
              >
                {query.includes('trash=true') ? <RotateCcw size={18} /> : <Trash2 size={18} />}
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle view"
            onClick={() => setList(!list)}
          >
            {list ? <LayoutGrid size={18} /> : <List size={18} />}
          </Button>
        </div>
      </div>
      {error && (
        <div className="notice error-text">
          {error}
          <Button variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {!loading && !items.length && !error && (
        <div className="empty-state">
          <ImageIcon size={36} />
          <h3>A story waiting to be filled</h3>
          <p>Your authorised photos will appear here after the first upload.</p>
        </div>
      )}
      <div className="gallery-scroll" ref={container}>
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((row) => (
            <div
              key={row.key}
              className={list ? 'media-list-row' : 'media-grid-row'}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: row.size,
                transform: `translateY(${row.start}px)`,
                gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`,
              }}
            >
              {items
                .slice(row.index * (list ? 1 : columns), (row.index + 1) * (list ? 1 : columns))
                .map((item) => (
                  <article
                    key={item._id}
                    className={`media-card ${selected.has(item._id) ? 'selected' : ''} ${list ? 'list-card' : ''}`}
                  >
                    <button
                      className="media-open"
                      onClick={() => setViewer(items.indexOf(item))}
                      aria-label={`Open ${item.name}`}
                    >
                      <Thumbnail item={item} />
                      {item.mime.startsWith('video/') && <Film className="video-icon" size={20} />}
                    </button>
                    <button
                      className="select-media"
                      aria-label={`Select ${item.name}`}
                      aria-pressed={selected.has(item._id)}
                      onClick={() =>
                        setSelected((old) => {
                          const n = new Set(old);
                          if (n.has(item._id)) n.delete(item._id);
                          else n.add(item._id);
                          return n;
                        })
                      }
                    >
                      {selected.has(item._id) && <Check size={14} />}
                    </button>
                    <div className="media-caption">
                      <span>{item.name}</span>
                      <button
                        aria-label="Toggle favourite"
                        className={item.favourite ? 'favourited' : ''}
                        onClick={() => void action(item._id, { favourite: !item.favourite })}
                      >
                        <Heart size={16} fill={item.favourite ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </article>
                ))}
            </div>
          ))}
        </div>
      </div>
      {loading && <div className="skeleton gallery-skeleton" />}
      {cursor && (
        <div className="load-more">
          <Button variant="outline" disabled={loading} onClick={() => void load(cursor)}>
            Load more memories
          </Button>
        </div>
      )}
      {viewer !== null && items[viewer] && (
        <Viewer
          item={items[viewer]}
          close={() => setViewer(null)}
          previous={() => setViewer((i) => Math.max(0, (i || 0) - 1))}
          next={() => setViewer((i) => Math.min(items.length - 1, (i || 0) + 1))}
        />
      )}
    </>
  );
}
function Thumbnail({ item }: { item: MediaItem }) {
  const [src, setSrc] = useState(''),
    [originalFor, setOriginalFor] = useState<string | null>(null);
  const thumbnail = !!item.thumbnailId && originalFor !== item._id;
  const canPreview = thumbnail || item.mime.startsWith('image/');
  useEffect(() => {
    let live = true;
    setSrc('');
    if (item.previewUrl && originalFor !== item._id) {
      setSrc(item.previewUrl);
      return () => {
        live = false;
      };
    }
    if (canPreview)
      void api<{ url: string }>(`media/${item._id}/access${thumbnail ? '?thumbnail=true' : ''}`)
        .then((r) => {
          if (live) setSrc(r.url);
        })
        .catch(() => {
          if (live && thumbnail) setOriginalFor(item._id);
        });
    return () => {
      live = false;
    };
  }, [item._id, item.previewUrl, originalFor, thumbnail, canPreview]);
  return src ? (
    <img
      src={src}
      loading="lazy"
      alt={item.name}
      onError={() => {
        setSrc('');
        if (thumbnail || (item.previewUrl && originalFor !== item._id)) setOriginalFor(item._id);
      }}
    />
  ) : (
    <div className="thumbnail-placeholder">
      {item.mime.startsWith('video/') ? <Film size={30} /> : <ImageIcon size={30} />}
      <span>{item.mime.startsWith('image/') ? 'Original available' : 'Private file'}</span>
    </div>
  );
}
function Viewer({
  item,
  close,
  previous,
  next,
}: {
  item: MediaItem;
  close: () => void;
  previous: () => void;
  next: () => void;
}) {
  const [src, setSrc] = useState(''),
    [error, setError] = useState(''),
    [zoom, setZoom] = useState(1),
    [info, setInfo] = useState(false),
    [pan, setPan] = useState({ x: 0, y: 0 });
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    setZoom(1);
    setError('');
    setPan({ x: 0, y: 0 });
    setSrc('');
    let live = true;
    void api<{ url: string }>(`media/${item._id}/access`)
      .then((r) => {
        if (live) setSrc(r.url);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [item._id]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('video')) return;
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowLeft') previous();
      if (e.key === 'ArrowRight') next();
    };
    document.addEventListener('keydown', listener);
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', listener);
      document.body.style.overflow = original;
    };
  }, [close, previous, next]);
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="viewer-top">
        <span>{item.name}</span>
        <div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
          >
            <ZoomOut />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(4, z + 0.5))}
          >
            <ZoomIn />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Photo information"
            onClick={() => setInfo(!info)}
          >
            <Info />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Close viewer" autoFocus onClick={close}>
            <X />
          </Button>
        </div>
      </div>
      <div className="viewer-content">
        <Button variant="ghost" size="icon" aria-label="Previous" onClick={previous}>
          <ChevronLeft />
        </Button>
        <div
          className="viewer-stage"
          onPointerDown={(e) => {
            if (!item.mime.startsWith('image/')) return;
            pointer.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!item.mime.startsWith('image/')) return;
            if (zoom > 1 && pointer.current) {
              setPan((p) => ({
                x: p.x + e.clientX - pointer.current!.x,
                y: p.y + e.clientY - pointer.current!.y,
              }));
              pointer.current = { x: e.clientX, y: e.clientY };
            }
          }}
          onPointerUp={(e) => {
            if (!item.mime.startsWith('image/')) return;
            if (zoom === 1 && pointer.current) {
              const diff = e.clientX - pointer.current.x;
              if (diff > 60) previous();
              if (diff < -60) next();
            }
            pointer.current = null;
          }}
        >
          {error ? (
            <div>
              <p>{error}</p>
              {src && (
                <a className="button outline" href={`${src}&download=1`}>
                  Download original
                </a>
              )}
            </div>
          ) : src ? (
            item.mime.startsWith('video/') ? (
              <video
                key={item._id}
                src={src}
                controls
                playsInline
                preload="metadata"
                onError={() =>
                  setError(
                    'This video could not be played. Its MOV/video codec may be unsupported by this browser. Download the original to play it in a compatible player.',
                  )
                }
              />
            ) : item.mime.startsWith('image/') ? (
              <img
                draggable={false}
                src={src}
                alt={item.name}
                style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}
                onError={() =>
                  setError(
                    'This format cannot be displayed by your browser. Download the original to view it.',
                  )
                }
              />
            ) : (
              <p>Download this original to open it in a compatible application.</p>
            )
          ) : (
            <p>Opening private original…</p>
          )}
        </div>
        <Button variant="ghost" size="icon" aria-label="Next" onClick={next}>
          <ChevronRight />
        </Button>
        {info && (
          <aside className="viewer-info">
            <h3>File details</h3>
            <p>{item.name}</p>
            <p>{bytes(item.size)}</p>
            <p>{item.mime}</p>
            <p>Uploaded {new Date(item.createdAt).toLocaleString()}</p>
            {item.capturedAt && <p>Captured {new Date(item.capturedAt).toLocaleString()}</p>}
            {item.width && item.height && (
              <p>
                {item.width} × {item.height} pixels
              </p>
            )}
            {item.latitude !== undefined && (
              <p>
                GPS {item.latitude?.toFixed(5)}, {item.longitude?.toFixed(5)}
              </p>
            )}
            <Button
              onClick={() => {
                void api<{ url: string }>(`media/${item._id}/access`).then((r) => {
                  window.location.href = `${r.url}&download=1`;
                });
              }}
            >
              <Download size={16} />
              Download original
            </Button>
          </aside>
        )}
      </div>
    </div>
  );
}
