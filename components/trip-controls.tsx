'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/uploads/client';
import { Button } from '@/components/ui/button';
import Gallery from './gallery';
import Link from 'next/link';
import { FaceCorrections, SelfieSearch } from './face-tools';
export default function TripGallery({
  tripId,
  personId,
  notify,
}: {
  tripId: string;
  personId?: string;
  notify: (s: string) => void;
}) {
  const [albums, setAlbums] = useState<{ _id: string; name: string }[]>([]),
    [album, setAlbum] = useState(''),
    [kind, setKind] = useState(''),
    [sort, setSort] = useState('upload'),
    [uploader, setUploader] = useState(''),
    [members, setMembers] = useState<{ userId: string; user?: { name: string } }[]>([]),
    [archived, setArchived] = useState(false);
  useEffect(() => {
    void api<{ albums: typeof albums; trip: { archived: boolean } }>(`trips/${tripId}`)
      .then((r) => {
        setAlbums(r.albums);
        setArchived(r.trip.archived);
      })
      .catch((e) => notify(e.message));
    void api<{ members: typeof members }>(`trips/${tripId}/members`)
      .then((r) => setMembers(r.members))
      .catch(() => {});
  }, [tripId, notify]);
  return (
    <>
      <div className="gallery-filters">
        <Button asChild variant="outline" size="sm">
          <Link href={`/downloads?tripId=${tripId}${personId ? `&personId=${personId}` : ''}`}>
            Download {personId ? 'person album' : 'trip'}
          </Link>
        </Button>
        <SelfieSearch tripId={tripId} notify={notify} />
        <select aria-label="Sort timeline" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="upload">Upload date</option>
          <option value="capture">Capture date</option>
        </select>
        <select aria-label="Album" value={album} onChange={(e) => setAlbum(e.target.value)}>
          <option value="">All albums</option>
          {albums.map((a) => (
            <option key={a._id} value={a._id}>
              {a.name}
            </option>
          ))}
        </select>
        <select aria-label="Media type" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All media</option>
          <option value="photo">Photos</option>
          <option value="video">Videos</option>
        </select>
        <select
          aria-label="Contributor"
          value={uploader}
          onChange={(e) => setUploader(e.target.value)}
        >
          <option value="">All contributors</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.user?.name || 'Member'}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            const name = prompt('Album name');
            if (!name) return;
            try {
              const a = await api<{ _id: string; name: string }>(`trips/${tripId}/albums`, 'POST', {
                name,
              });
              setAlbums((old) => [...old, a]);
              setAlbum(a._id);
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          New album
        </Button>
        {album && (
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              const name = prompt('Rename album', albums.find((a) => a._id === album)?.name);
              if (!name) return;
              try {
                await api(`trips/${tripId}/albums/${album}`, 'PATCH', { name });
                setAlbums((a) => a.map((x) => (x._id === album ? { ...x, name } : x)));
              } catch (e) {
                notify((e as Error).message);
              }
            }}
          >
            Rename album
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            if (
              !confirm(
                archived
                  ? 'Reopen this trip for uploads?'
                  : 'Archive this trip and disable new uploads?',
              )
            )
              return;
            try {
              await api(`trips/${tripId}`, 'PATCH', { archived: !archived });
              setArchived(!archived);
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          {archived ? 'Reopen trip' : 'Archive trip'}
        </Button>
      </div>
      <Gallery
        notify={notify}
        albums={albums}
        query={`tripId=${tripId}&sort=${sort}&kind=${kind}&uploader=${uploader}${album ? `&albumId=${album}` : ''}${personId ? `&personId=${personId}` : ''}`}
      />
      {personId && <FaceCorrections tripId={tripId} personId={personId} notify={notify} />}
    </>
  );
}
