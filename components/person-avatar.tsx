'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/uploads/client';
import { faceCrop } from '@/lib/ai/avatar';
export type PersonAvatarData = { mediaId: string; box: number[]; width?: number; height?: number };
export default function PersonAvatar({
  avatar,
  name,
}: {
  avatar: PersonAvatarData | null;
  name: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [src, setSrc] = useState(''),
    [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null),
    [failed, setFailed] = useState(false);
  const mediaId = avatar?.mediaId;
  useEffect(() => {
    setSrc('');
    setFailed(false);
    setDimensions(null);
    if (!mediaId) return;
    let live = true;
    const load = () => {
      void api<{ url: string }>(`media/${mediaId}/access?thumbnail=true`)
        .then((result) => {
          if (live) setSrc(result.url);
        })
        .catch(() => {
          if (live) setFailed(true);
        });
    };
    if (!('IntersectionObserver' in window)) {
      load();
      return () => {
        live = false;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: '200px' },
    );
    if (ref.current) observer.observe(ref.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [mediaId]);
  let width = avatar?.width,
    height = avatar?.height;
  if (
    width &&
    height &&
    dimensions &&
    Math.abs(width / height - dimensions.width / dimensions.height) > 0.1
  )
    [width, height] = [height, width];
  const crop = faceCrop(avatar?.box, width, height);
  return (
    <div className="person-avatar" ref={ref}>
      {src && !failed ? (
        <img
          src={src}
          alt={`Photo of ${name}`}
          loading="lazy"
          style={crop || { width: '100%', height: '100%', objectFit: 'cover' }}
          onLoad={(e) =>
            setDimensions({
              width: e.currentTarget.naturalWidth,
              height: e.currentTarget.naturalHeight,
            })
          }
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="person-avatar-fallback">
          {name === 'Unnamed person'
            ? '?'
            : name
                .trim()
                .split(/\s+/)
                .map((n) => n[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
        </span>
      )}
    </div>
  );
}
