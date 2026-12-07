'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  Cloud,
  LayoutDashboard,
  Map,
  Images,
  Film,
  Users,
  Clock,
  Heart,
  UploadCloud,
  Download,
  Trash2,
  Settings,
  ShieldCheck,
  Plus,
  Search,
  Bell,
  Menu,
  X,
  Sun,
  Moon,
  FolderOpen,
  HardDrive,
  ScanFace,
  CalendarDays,
  MoreHorizontal,
  LogOut,
  CheckCircle2,
  Copy,
  Mountain,
  LockKeyhole,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/uploads/client';
import { bytes } from '@/lib/utils';
import Gallery from '@/components/gallery';
import TripGallery from '@/components/trip-controls';
import Uploads from '@/components/uploads';
import AIProcessor from '@/components/ai-processor';
import {
  BackgroundAIIdentity,
  BackgroundAIStatus,
  BackgroundAISettings,
} from '@/components/background-ai';
import type { MediaItem } from '@/components/gallery';
import PersonAvatar, { type PersonAvatarData } from '@/components/person-avatar';
import UserAvatar from '@/components/user-avatar';
type Trip = {
  _id: string;
  name: string;
  description: string;
  startDate?: string;
  endDate?: string;
  usedBytes: number;
  quotaBytes: number;
  archived: boolean;
};
type Me = {
  user: {
    _id: string;
    name: string;
    email: string;
    image?: string;
    role: string;
    aiProcessingEnabled?: boolean;
  };
  trips: Trip[];
};
const links = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/trips', label: 'Trips', icon: Map },
  { href: '/gallery', label: 'All photos', icon: Images },
  { href: '/gallery?kind=video', label: 'Videos', icon: Film },
  { href: '/people', label: 'People', icon: Users },
  { href: '/recent', label: 'Recent', icon: Clock },
  { href: '/favourites', label: 'Favourites', icon: Heart },
  { href: '/uploads', label: 'Uploads', icon: UploadCloud },
  { href: '/downloads', label: 'Downloads', icon: Download },
  { href: '/trash', label: 'Trash', icon: Trash2 },
];
export default function Workspace({ path }: { path: string[] }) {
  const router = useRouter(),
    [me, setMe] = useState<Me | null>(null),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [mobile, setMobile] = useState(false),
    [dark, setDark] = useState(false),
    [search, setSearch] = useState(''),
    [trip, setTrip] = useState<Trip | null>(null),
    [refresh, setRefresh] = useState(0);
  const page = path[0],
    tripId = page === 'trips' && path[1] && path[1] !== 'create' ? path[1] : undefined;
  const notify = useCallback((s: string) => setToast(s), []);
  useEffect(() => {
    const theme = localStorage.getItem('saicloud-theme');
    setDark(theme === 'dark');
    document.documentElement.dataset.theme = theme || 'light';
  }, []);
  useEffect(() => {
    setError('');
    void api<Me>('me')
      .then(setMe)
      .catch((e) => setError(e.message));
  }, [refresh]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (tripId)
      void api<{ trip: Trip }>(`trips/${tripId}`)
        .then((r) => setTrip(r.trip))
        .catch((e) => setError(e.message));
    else setTrip(null);
  }, [tripId, refresh]);
  useEffect(() => {
    if (page === 'invite') {
      sessionStorage.setItem('inviteReturn', `/invite/${path[1]}`);
      if (me)
        void api<{ tripId: string }>(`invitations/${path[1]}`, 'POST', {})
          .then((r) => {
            sessionStorage.removeItem('inviteReturn');
            router.push(`/trips/${r.tripId}`);
          })
          .catch((e) => setError(e.message));
    }
  }, [page, path, me, router]);
  const title =
    trip?.name ||
    {
      dashboard: 'Your memories, together',
      trips: path[1] === 'create' ? 'A new adventure' : 'Your trips',
      gallery: 'All your memories',
      people: 'The people in your stories',
      recent: 'Freshly remembered',
      favourites: 'Close to your heart',
      uploads: 'Upload memories',
      downloads: 'Your downloads',
      trash: 'Recycle bin',
      settings: 'Your account',
      admin:
        path[1] === 'ai'
          ? 'Face processing'
          : path[1] === 'storage'
            ? 'Storage overview'
            : 'Cloud administration',
      invite: 'Joining your adventure',
    }[page] ||
    'Page not found';
  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    localStorage.setItem('saicloud-theme', next ? 'dark' : 'light');
  }
  const admin = me && ['Owner', 'Admin'].includes(me.user.role),
    used = me?.trips.reduce((s, t) => s + t.usedBytes, 0) || 0;
  return (
    <div className="app-shell">
      <BackgroundAIIdentity user={me?.user || null} />
      <aside className={`sidebar ${mobile ? 'open' : ''}`}>
        <Link className="brand" href="/dashboard">
          <span className="brand-icon">
            <Cloud size={24} />
          </span>
          SaiCloud <em>AI</em>
        </Link>
        <Button className="new-upload" asChild>
          <Link href={tripId ? `/trips/${tripId}/upload` : '/uploads'}>
            <Plus size={19} />
            Upload memories
          </Link>
        </Button>
        <span className="nav-label">YOUR LIBRARY</span>
        <nav className="side-nav">
          {links.map((l) => (
            <Link
              onClick={() => setMobile(false)}
              href={l.href}
              key={l.label}
              className={
                (page === 'dashboard' && l.label === 'Overview') ||
                (page === l.href.slice(1).split('?')[0] && l.label !== 'Videos')
                  ? 'active'
                  : ''
              }
            >
              <l.icon size={19} />
              {l.label}
              {l.label === 'Trips' && me && <span>{me.trips.length}</span>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {admin && (
            <Link href="/admin" className="settings-link">
              <ShieldCheck size={19} />
              Administration
            </Link>
          )}
          <Link href="/settings" className="settings-link">
            <Settings size={19} />
            Settings
          </Link>
          <div className="storage-card">
            <div>
              <HardDrive size={17} />
              <strong>Your trip storage</strong>
            </div>
            <progress max={5 * 1024 ** 4} value={used} />
            <p>{bytes(used)} across your trips</p>
            <span>Private Google Drive storage</span>
          </div>
          <button
            className="profile-button"
            onClick={() => void signOut({ callbackUrl: '/login' })}
          >
            <UserAvatar name={me?.user.name} image={me?.user.image} />
            <span>
              <strong>{me?.user.name || 'Your account'}</strong>
              <small>{me?.user.role || 'Sign in to continue'}</small>
            </span>
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      {mobile && (
        <button
          className="sidebar-scrim"
          aria-label="Close menu"
          onClick={() => setMobile(false)}
        />
      )}
      <div className="main-column">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Open menu" onClick={() => setMobile(!mobile)}>
            <Menu />
          </button>
          <form
            className="search-box"
            onSubmit={(e) => {
              e.preventDefault();
              if (search.trim()) router.push('/gallery?q=' + encodeURIComponent(search.trim()));
            }}
          >
            <Search size={18} />
            <input
              aria-label="Search memories"
              placeholder="Find a memory…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <kbd>⌘ K</kbd>
          </form>
          <div className="topbar-right">
            {me && <BackgroundAIStatus />}
            <span className="private-badge">
              <LockKeyhole size={13} />
              Private workspace
            </span>
            <button aria-label="Toggle theme" onClick={toggleTheme}>
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <button aria-label="Notifications" onClick={() => notify('No new notifications.')}>
              <Bell size={19} />
            </button>
            <UserAvatar name={me?.user.name} image={me?.user.image} small />
          </div>
        </header>
        <main className="workspace-main">
          <div className="page-heading">
            <div>
              <div className="breadcrumb">
                MY CLOUD <span>/</span> {tripId ? 'TRIPS' : page.toUpperCase()}
              </div>
              <h1>{title}</h1>
              <p>
                {trip?.description ||
                  {
                    dashboard: 'One home for all the moments you share.',
                    trips: 'Big adventures. Small moments. All in one place.',
                    gallery: 'Every photo, privately preserved in original quality.',
                    recent: 'The latest moments from your shared adventures.',
                    favourites: 'The moments you keep coming back to.',
                    admin: 'Manage your people, processing and private storage.',
                  }[page] ||
                  'Your Memories. Your People. Your Cloud.'}
              </p>
            </div>
            {page === 'trips' && !path[1] && admin && (
              <Button asChild>
                <Link href="/trips/create">
                  <Plus size={17} />
                  New trip
                </Link>
              </Button>
            )}
            {page === 'dashboard' && (
              <Button asChild>
                <Link href="/uploads">
                  <UploadCloud size={17} />
                  Upload photos
                </Link>
              </Button>
            )}
          </div>
          {error ? (
            <div className="configuration-state">
              <ShieldCheck size={32} />
              <h2>
                {error.includes('Sign in')
                  ? 'Your memories are private'
                  : 'Your cloud needs attention'}
              </h2>
              <p>{error}</p>
              <div className="toolbar-actions">
                <Button asChild>
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button variant="outline" onClick={() => setRefresh((n) => n + 1)}>
                  Retry connection
                </Button>
              </div>
              <small>New installation? Configure OAuth, MongoDB and Drive using README.md.</small>
            </div>
          ) : !me ? (
            <div className="skeleton" style={{ height: 300 }} />
          ) : (
            <>
              {tripId && (
                <nav className="trip-tabs">
                  {[
                    ['Photos', ''],
                    ['People', '/people'],
                    ['Upload', '/upload'],
                    ['Members', '/members'],
                  ].map(([label, suffix]) => (
                    <Link
                      key={label}
                      className={(suffix ? `/${path[2]}` === suffix : !path[2]) ? 'active' : ''}
                      href={`/trips/${tripId}${suffix}`}
                    >
                      {label}
                    </Link>
                  ))}
                  <span className="grow" />
                  <span>{bytes(trip?.usedBytes || 0)}</span>
                </nav>
              )}
              {page === 'dashboard' && (
                <>
                  <motion.section
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="welcome-card"
                  >
                    <div>
                      <span className="eyebrow">MAKE ROOM FOR THE GOOD STUFF</span>
                      <h2>
                        Trips end.
                        <br />
                        The memories stay.
                      </h2>
                      <p>
                        Your favourite places, with your favourite people.
                        <br />
                        Keep every moment together in your private cloud.
                      </p>
                      <Button asChild variant="outline">
                        <Link href="/trips">Explore your trips</Link>
                      </Button>
                    </div>
                    <div className="welcome-illustration">
                      <Mountain size={165} strokeWidth={0.7} />
                      <div className="illustration-sun" />
                      <span>COLLECT MOMENTS, TOGETHER</span>
                    </div>
                  </motion.section>
                  <div className="stats-grid">
                    <Stat icon={Map} value={me.trips.length} label="Shared adventures" />
                    <Stat icon={HardDrive} value={bytes(used)} label="Originals preserved" />
                    <Stat icon={ShieldCheck} value="Private" label="Only your invited circle" />
                    <Stat icon={ScanFace} value="On-device" label="Optional face recognition" />
                  </div>
                  <div className="section-heading">
                    <h2>Your adventures</h2>
                    <Link href="/trips">View all trips</Link>
                  </div>
                  <TripCards trips={me.trips.slice(0, 3)} />
                  <div className="section-heading">
                    <h2>Recent memories</h2>
                    <Link href="/recent">View recent uploads</Link>
                  </div>
                  <Gallery notify={notify} />
                </>
              )}
              {page === 'trips' && !path[1] && <TripCards trips={me.trips} />}
              {page === 'trips' && path[1] === 'create' && <CreateTrip notify={notify} />}
              {tripId && (!path[2] || (path[2] === 'people' && path[3])) && (
                <TripGallery tripId={tripId} personId={path[3]} notify={notify} />
              )}
              {tripId && path[2] === 'upload' && <Uploads tripId={tripId} notify={notify} />}
              {tripId && path[2] === 'members' && <Members tripId={tripId} notify={notify} />}
              {tripId && path[2] === 'people' && !path[3] && (
                <People tripId={tripId} notify={notify} />
              )}
              {['gallery', 'recent', 'favourites', 'trash'].includes(page) && (
                <Gallery
                  query={
                    page === 'favourites'
                      ? 'favourites=true'
                      : page === 'trash'
                        ? 'trash=true'
                        : typeof window !== 'undefined'
                          ? new URLSearchParams(window.location.search).toString()
                          : ''
                  }
                  notify={notify}
                />
              )}
              {['uploads', 'people'].includes(page) && (
                <>
                  <div className="notice">
                    <FolderOpen size={20} />
                    Choose a trip to{' '}
                    {page === 'uploads' ? 'upload originals' : 'explore people albums'}. Access and
                    face data are isolated per trip.
                  </div>
                  <div className="trip-choice-list">
                    {me.trips.map((t) => (
                      <Link
                        key={t._id}
                        href={`/trips/${t._id}/${page === 'uploads' ? 'upload' : 'people'}`}
                      >
                        <FolderOpen />
                        <strong>{t.name}</strong>
                        <span>{bytes(t.usedBytes)}</span>
                      </Link>
                    ))}
                    {!me.trips.length && <EmptyTrip />}
                  </div>
                </>
              )}
              {page === 'settings' && <Account me={me} notify={notify} />}
              {page === 'downloads' && <Downloads notify={notify} />}
              {page === 'admin' && (admin || path[1] === 'ai') && (
                <>
                  {path[1] === 'ai' ? (
                    <AIProcessor />
                  ) : (
                    <Admin notify={notify} storageOnly={path[1] === 'storage'} />
                  )}
                </>
              )}
              {page === 'admin' && !admin && path[1] !== 'ai' && (
                <div className="notice">Administrator access is required.</div>
              )}
              {page === 'invite' && <p>Verifying your invitation…</p>}
            </>
          )}
          <footer className="workspace-footer">
            <Cloud size={15} /> Your memories belong to you.<span>SAICLOUD AI</span>
          </footer>
        </main>
      </div>
      <nav className="mobile-bottom">
        {[
          [LayoutDashboard, 'Home', '/dashboard'],
          [Map, 'Trips', '/trips'],
          [Plus, 'Upload', '/uploads'],
          [Users, 'People', '/people'],
          [Settings, 'Profile', '/settings'],
        ].map(([Icon, label, href]) => {
          const I = Icon as typeof Cloud;
          return (
            <Link key={String(label)} href={String(href)}>
              <I size={20} />
              <span>{String(label)}</span>
            </Link>
          );
        })}
      </nav>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={19} />
          <span>{toast}</span>
          <button aria-label="Dismiss" onClick={() => setToast('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
function Stat({
  icon: Icon,
  value,
  label,
}: {
  icon: typeof Cloud;
  value: string | number;
  label: string;
}) {
  return (
    <div className="stat">
      <div className="stat-icon">
        <Icon size={21} />
      </div>
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}
function EmptyTrip() {
  return (
    <div className="empty-state">
      <Map size={32} />
      <h3>Your next adventure starts here</h3>
      <p>An administrator can create a trip, or invite you to an existing one.</p>
    </div>
  );
}
function TripCards({ trips }: { trips: Trip[] }) {
  if (!trips.length) return <EmptyTrip />;
  return (
    <div className="trip-grid">
      {trips.map((trip, i) => (
        <Link href={`/trips/${trip._id}`} key={trip._id} className="trip-card">
          <div className={`trip-art art-${i % 3}`}>
            <Mountain size={100} strokeWidth={0.6} />
            <span className="trip-private">
              <LockKeyhole size={12} />
              {trip.archived ? 'Archived' : 'Private trip'}
            </span>
          </div>
          <div className="trip-card-content">
            <h3>
              {trip.name}
              <MoreHorizontal size={18} />
            </h3>
            <p>{trip.description || 'A shared adventure, privately preserved.'}</p>
            <div>
              <span>
                <CalendarDays size={14} />
                {trip.startDate || 'Dates to be decided'}
              </span>
              <span>{bytes(trip.usedBytes)}</span>
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}
function CreateTrip({ notify }: { notify: (s: string) => void }) {
  const router = useRouter(),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="panel form-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const data = new FormData(e.currentTarget);
        try {
          const result = await api<{ _id: string }>('trips', 'POST', Object.fromEntries(data));
          router.push(`/trips/${result._id}`);
        } catch (e) {
          notify((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <span className="feature-icon">
        <Map />
      </span>
      <h2>Where are we going?</h2>
      <p>Give your group a private home for all the photos along the way.</p>
      <label>
        Trip name
        <input name="name" required maxLength={100} placeholder="A weekend in the mountains" />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={2000}
          placeholder="The places, the plans, the people…"
        />
      </label>
      <div className="form-grid">
        <label>
          From
          <input type="date" name="startDate" />
        </label>
        <label>
          To
          <input type="date" name="endDate" />
        </label>
      </div>
      <Button disabled={busy} type="submit">
        {busy ? 'Creating private folders…' : 'Create trip'}
      </Button>
      <p className="muted">Creates private Drive folders. A storage connection is required.</p>
    </form>
  );
}
function Members({ tripId, notify }: { tripId: string; notify: (s: string) => void }) {
  const [members, setMembers] = useState<
      { _id: string; role: string; user?: { name: string; email: string; image?: string } }[]
    >([]),
    [invite, setInvite] = useState(''),
    [qr, setQr] = useState(''),
    [inviteKind, setInviteKind] = useState<'link' | 'email'>('link'),
    [inviteLinks, setInviteLinks] = useState<
      { _id: string; role: string; expiresAt: string; uses?: number }[]
    >([]),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ members: typeof members }>(`trips/${tripId}/members`)
      .then((r) => setMembers(r.members))
      .catch((e) => notify(e.message));
    void api<{ invitations: typeof inviteLinks }>(`trips/${tripId}/invitations`)
      .then((result) => setInviteLinks(result.invitations))
      .catch(() => {});
  }, [tripId, notify]);
  return (
    <div className="two-columns">
      <section className="panel">
        <h2>Your travel companions</h2>
        {members.map((m) => (
          <div key={m._id} className="member-row">
            <UserAvatar name={m.user?.name} image={m.user?.image} />
            <div className="grow">
              <strong>{m.user?.name}</strong>
              <p>{m.user?.email}</p>
            </div>
            <span className="badge">{m.role}</span>
            {m.role !== 'Owner' && (
              <>
                <select
                  aria-label={`Role for ${m.user?.name}`}
                  value={m.role}
                  style={{ width: 125, fontSize: 12 }}
                  onChange={async (e) => {
                    const role = e.target.value;
                    try {
                      await api(`trips/${tripId}/members/${m._id}`, 'PATCH', { role });
                      setMembers((all) => all.map((x) => (x._id === m._id ? { ...x, role } : x)));
                    } catch (e) {
                      notify((e as Error).message);
                    }
                  }}
                >
                  <option>Admin</option>
                  <option>Contributor</option>
                  <option>Viewer</option>
                </select>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    if (!confirm('Remove this member’s access to this trip?')) return;
                    try {
                      await api(`trips/${tripId}/members/${m._id}`, 'DELETE');
                      setMembers((all) => all.filter((x) => x._id !== m._id));
                    } catch (e) {
                      notify((e as Error).message);
                    }
                  }}
                >
                  Remove
                </Button>
              </>
            )}
          </div>
        ))}
      </section>
      <form
        className="panel form-panel"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const data = new FormData(e.currentTarget);
          try {
            const r = await api<{ url: string }>(`trips/${tripId}/invitations`, 'POST', {
              ...Object.fromEntries(data),
              kind: inviteKind,
            });
            setInvite(r.url);
            setQr(await QRCode.toDataURL(r.url));
            const active = await api<{ invitations: typeof inviteLinks }>(
              `trips/${tripId}/invitations`,
            );
            setInviteLinks(active.invitations);
          } catch (e) {
            notify((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>Bring your friends together</h2>
        <p>
          Create one link for your group. Friends sign in with Google and join automatically. Links
          expire after seven days and can be revoked.
        </p>
        <label>
          Invitation type
          <select
            value={inviteKind}
            onChange={(e) => {
              setInviteKind(e.target.value as 'link' | 'email');
              setInvite('');
              setQr('');
            }}
          >
            <option value="link">Shareable group link</option>
            <option value="email">Invite one email address</option>
          </select>
        </label>
        {inviteKind === 'email' && (
          <label>
            Email
            <input type="email" name="email" required placeholder="friend@example.com" />
          </label>
        )}
        <label>
          Trip role
          <select name="role">
            <option>Contributor</option>
            <option>Viewer</option>
          </select>
        </label>
        {inviteKind === 'link' && (
          <p className="muted">
            Anyone with this link can join this trip with the selected role. Share it with your
            group.
          </p>
        )}
        <Button disabled={busy}>{busy ? 'Creating…' : 'Create invitation'}</Button>
        {invite && (
          <div className="invitation-result">
            <img src={qr} alt="Trip invitation QR code" />
            <code>{invite}</code>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(invite).then(() => notify('Invitation copied.'));
              }}
            >
              <Copy size={16} />
              Copy link
            </Button>
          </div>
        )}
        {inviteLinks.length > 0 && (
          <div className="active-invites">
            <h3>Active group links</h3>
            {inviteLinks.map((inv) => (
              <div className="data-row" key={inv._id}>
                <span>
                  {inv.role} · {inv.uses || 0} joined
                  <br />
                  <small>Expires {new Date(inv.expiresAt).toLocaleDateString()}</small>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await api(`trips/${tripId}/invitations/${inv._id}`, 'DELETE');
                      setInviteLinks((all) => all.filter((x) => x._id !== inv._id));
                      notify('Invitation link revoked.');
                    } catch (error) {
                      notify((error as Error).message);
                    }
                  }}
                >
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
function People({ tripId, notify }: { tripId: string; notify: (s: string) => void }) {
  const [selected, setSelected] = useState<string[]>([]),
    [merging, setMerging] = useState(false),
    [canEdit, setCanEdit] = useState(false);
  const [people, setPeople] = useState<
    { _id: string; name: string; count: number; avatar: PersonAvatarData | null }[]
  >([]);
  useEffect(() => {
    const load = () => {
      void api<{ people: typeof people; canEdit: boolean }>(`trips/${tripId}/people`)
        .then((r) => {
          setPeople(r.people);
          setCanEdit(r.canEdit);
          setSelected((old) => old.filter((id) => r.people.some((person) => person._id === id)));
        })
        .catch((e) => notify(e.message));
    };
    load();
    window.addEventListener('saicloud:people-updated', load);
    return () => window.removeEventListener('saicloud:people-updated', load);
  }, [tripId, notify]);
  async function mergeSelected() {
    if (selected.length < 2 || merging) return;
    if (
      !confirm(
        `Merge these ${selected.length} groups as the same person? The first selected group's name will be kept.`,
      )
    )
      return;
    setMerging(true);
    try {
      const result = await api<{ targetId: string; count: number }>(
        `trips/${tripId}/people/merge`,
        'POST',
        {
          targetId: selected[0],
          sourceIds: selected.slice(1),
        },
      );
      setPeople((old) =>
        old
          .filter((p) => !selected.includes(p._id) || p._id === result.targetId)
          .map((p) => (p._id === result.targetId ? { ...p, count: result.count } : p)),
      );
      setSelected([]);
      window.dispatchEvent(new Event('saicloud:people-updated'));
      notify('Selected groups merged. Their photos are together now.');
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setMerging(false);
    }
  }
  return (
    <>
      <div className="notice">
        <ScanFace size={22} />
        <span>
          Your people albums update automatically. Names and face data stay inside this trip. Rename
          or correct groups whenever needed.
        </span>
        <Link href="/admin/ai">Processing status</Link>
      </div>
      {canEdit && people.length > 1 && (
        <div className="people-merge-toolbar">
          <p>Select groups showing the same person. The first selected group keeps its name.</p>
          <div className="toolbar-actions">
            <Button disabled={selected.length < 2 || merging} onClick={() => void mergeSelected()}>
              {merging ? 'Merging…' : `Merge selected (${selected.length})`}
            </Button>
            {selected.length > 0 && (
              <Button variant="ghost" disabled={merging} onClick={() => setSelected([])}>
                Clear selection
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="people-grid">
        {people.map((p) => (
          <article key={p._id} className={selected.includes(p._id) ? 'person-selected' : undefined}>
            {canEdit && (
              <label className="person-select">
                <input
                  type="checkbox"
                  checked={selected.includes(p._id)}
                  disabled={merging}
                  aria-label={`Select ${p.name}, ${p.count} face matches for merging`}
                  onChange={(event) =>
                    setSelected((old) =>
                      event.target.checked ? [...old, p._id] : old.filter((id) => id !== p._id),
                    )
                  }
                />
                {selected[0] === p._id ? 'Keep this group' : 'Select to merge'}
              </label>
            )}
            <Link href={`/trips/${tripId}/people/${p._id}`}>
              <PersonAvatar avatar={p.avatar} name={p.name} />
              <h3>{p.name}</h3>
              <p>{p.count} face matches</p>
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const name = prompt('Person name', p.name);
                if (name)
                  try {
                    await api(`trips/${tripId}/people/${p._id}`, 'PATCH', { name });
                    setPeople((old) => old.map((x) => (x._id === p._id ? { ...x, name } : x)));
                  } catch (e) {
                    notify((e as Error).message);
                  }
              }}
            >
              Rename person
            </Button>
          </article>
        ))}
      </div>
      {!people.length && (
        <div className="empty-state">
          <ScanFace size={36} />
          <h3>Familiar faces will appear here</h3>
          <p>Groups appear after an authorised device processes consented photos.</p>
        </div>
      )}
    </>
  );
}
function Account({ me, notify }: { me: Me; notify: (s: string) => void }) {
  const [name, setName] = useState(me.user.name);
  return (
    <div className="settings-stack">
      <form
        className="panel form-panel"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('me', 'PATCH', { name });
            notify('Profile updated.');
          } catch (e) {
            notify((e as Error).message);
          }
        }}
      >
        <h2>Your profile</h2>
        <UserAvatar name={me.user.name} image={me.user.image} />
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        </label>
        <label>
          Email
          <input value={me.user.email} disabled />
        </label>
        <Button>Save profile</Button>
      </form>
      <BackgroundAISettings />
      <section className="panel">
        <h2>Face recognition & consent</h2>
        <p>
          Face processing is optional and isolated per trip. Only enable it when you have permission
          from the people pictured. Turning it off cancels processing of your contributions. Ask a
          trip administrator to delete existing biometric data.
        </p>
        {me.trips.map((t) => (
          <ConsentRow key={t._id} trip={t} notify={notify} />
        ))}
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await api('logout-all', 'POST', {});
              await signOut({ callbackUrl: '/login' });
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          Sign out all sessions
        </Button>
      </section>
    </div>
  );
}
function ConsentRow({ trip, notify }: { trip: Trip; notify: (s: string) => void }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    void api<{ membership: { aiConsent: boolean } }>(`trips/${trip._id}`)
      .then((r) => setEnabled(r.membership.aiConsent))
      .catch(() => {});
  }, [trip._id]);
  return (
    <div className="consent-row">
      <span>{trip.name}</span>
      <label className="check-label">
        <input
          type="checkbox"
          checked={enabled}
          onChange={async (e) => {
            const next = e.target.checked;
            try {
              await api(`trips/${trip._id}/consent`, 'POST', { consent: next });
              setEnabled(next);
              notify(
                next
                  ? 'Trip face consent enabled.'
                  : 'Consent withdrawn; pending processing cancelled.',
              );
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        />
        Enable face processing
      </label>
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          if (
            !confirm(
              'Trip administrators only: delete ALL face detections and person groups in this trip and disable consent for everyone? Originals are preserved.',
            )
          )
            return;
          try {
            await api(`trips/${trip._id}/biometrics`, 'DELETE');
            setEnabled(false);
            notify('Trip biometric data deleted.');
          } catch (e) {
            notify((e as Error).message);
          }
        }}
      >
        Delete trip biometrics
      </Button>
    </div>
  );
}
function Downloads({ notify }: { notify: (s: string) => void }) {
  const [items, setItems] = useState<MediaItem[]>([]),
    [source, setSource] = useState(''),
    [nextPage, setNextPage] = useState<string | null>(null),
    [progress, setProgress] = useState(''),
    [busy, setBusy] = useState(false),
    [controller, setController] = useState<AbortController | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search),
      tripId = params.get('tripId');
    if (tripId) {
      const query = `tripId=${encodeURIComponent(tripId)}${params.get('personId') ? `&personId=${encodeURIComponent(params.get('personId')!)}` : ''}`;
      setSource(query);
      void api<{ items: MediaItem[]; cursor: string | null }>(`media?${query}`)
        .then((r) => {
          setItems(r.items);
          setNextPage(r.cursor);
        })
        .catch((e) => notify(e.message));
      return;
    }
    try {
      setItems(JSON.parse(localStorage.getItem('saicloud-downloads') || '[]'));
    } catch {}
  }, [notify]);
  async function individual(item: MediaItem) {
    try {
      const r = await api<{ url: string }>(`media/${item._id}/access`);
      window.location.assign(`${r.url}&download=1`);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function zip() {
    const picker = (
      window as unknown as {
        showSaveFilePicker?: (
          options: unknown,
        ) => Promise<{ createWritable: () => Promise<WritableStream> }>;
      }
    ).showSaveFilePicker;
    if (!picker) {
      notify(
        'This browser cannot stream ZIP files to disk. Use individual original downloads below.',
      );
      return;
    }
    let sink: WritableStream | undefined;
    const abort = new AbortController();
    setController(abort);
    try {
      const file = await picker({
        suggestedName: 'SaiCloud-memories.zip',
        types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
      });
      sink = await file.createWritable();
      setBusy(true);
      const { ZipWriter } = await import('@zip.js/zip.js');
      const writer = new ZipWriter(sink);
      const usedNames = new Set<string>();
      async function* originals() {
        if (!source) {
          yield* items;
          return;
        }
        let cursor: string | null = null;
        do {
          abort.signal.throwIfAborted();
          const page: { items: MediaItem[]; cursor: string | null } = await api(
            `media?${source}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
            'GET',
            undefined,
            abort.signal,
          );
          for (const item of page.items) yield item;
          cursor = page.cursor;
        } while (cursor);
      }
      let i = 0;
      for await (const item of originals()) {
        abort.signal.throwIfAborted();
        const r = await api<{ url: string }>(`media/${item._id}/access`),
          response = await fetch(r.url, { signal: abort.signal });
        if (!response.ok || !response.body) throw Error('Download interrupted');
        let name = item.name;
        if (usedNames.has(name)) name = `${i + 1}-${name}`;
        usedNames.add(name);
        await writer.add(name, response.body, {
          level: 0,
          signal: abort.signal,
          onprogress: (loaded, total) =>
            setProgress(
              `${i + 1}${source ? ' files' : `/${items.length}`} · ${bytes(loaded)} / ${bytes(total)}`,
            ),
        });
        i++;
      }
      await writer.close();
      setProgress('Archive saved to your device.');
    } catch (e) {
      try {
        await sink?.abort();
      } catch {}
      notify((e as Error).message);
    } finally {
      setBusy(false);
      setController(null);
    }
  }
  return (
    <section className="panel">
      <div className="section-heading">
        <h2>Originals, ready to go</h2>
        <Button disabled={!items.length || busy} onClick={() => void zip()}>
          <Download size={17} />
          Save streaming ZIP
        </Button>
        {busy && (
          <Button variant="outline" onClick={() => controller?.abort()}>
            Cancel download
          </Button>
        )}
      </div>
      <p>
        Choose photos in the gallery to add them here. ZIP downloads stream directly to disk in
        compatible browsers. Individual downloads are available everywhere.
      </p>
      {progress && <div className="notice">{progress}</div>}
      {source && (
        <div className="notice">
          ZIP export includes every currently authorised original in this album, fetched one page at
          a time. The individual-download list below is paginated.
        </div>
      )}
      {items.map((item) => (
        <div className="download-row" key={item._id}>
          <Images size={19} />
          <span className="grow">
            {item.name}
            <small>{bytes(item.size)}</small>
          </span>
          <Button variant="outline" size="sm" onClick={() => void individual(item)}>
            Download original
          </Button>
        </div>
      ))}
      {nextPage && (
        <Button
          variant="outline"
          onClick={async () => {
            try {
              const page = await api<{ items: MediaItem[]; cursor: string | null }>(
                `media?${source}&cursor=${encodeURIComponent(nextPage)}`,
              );
              setItems((i) => [...i, ...page.items]);
              setNextPage(page.cursor);
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          Load next files
        </Button>
      )}
      {!items.length && (
        <div className="empty-state">
          <Download size={34} />
          <h3>Take your memories with you</h3>
          <p>Select files in a gallery, then choose Download.</p>
        </div>
      )}
    </section>
  );
}
type AdminData = {
  totalMedia: number;
  photos: number;
  videos: number;
  faces: number;
  people: number;
  users: {
    _id: string;
    name: string;
    email: string;
    image?: string;
    role: string;
    disabled?: boolean;
  }[];
  trips: Trip[];
  jobs: { _id: string; count: number }[];
  activeDevices: string[];
  settings?: { uploadsEnabled: boolean; aiEnabled: boolean; threshold: number };
  activity: { _id: string; action: string; createdAt: string }[];
};
function Admin({ notify, storageOnly }: { notify: (s: string) => void; storageOnly: boolean }) {
  const [data, setData] = useState<AdminData | null>(null),
    [quota, setQuota] = useState<{ limit?: string; usage?: string } | null>(null);
  useEffect(() => {
    void api<AdminData>('admin')
      .then(setData)
      .catch((e) => notify(e.message));
    void api<{ storageQuota: { limit?: string; usage?: string } }>('admin/storage')
      .then((r) => setQuota(r.storageQuota))
      .catch((e) => notify(e.message));
  }, [notify]);
  async function setting(key: string, value: boolean) {
    try {
      await api('admin/settings', 'PATCH', { [key]: value });
      setData((d) =>
        d
          ? {
              ...d,
              settings: {
                uploadsEnabled: true,
                aiEnabled: true,
                threshold: 0.65,
                ...d.settings,
                [key]: value,
              },
            }
          : d,
      );
      notify('Application settings updated.');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  if (!data) return <div className="skeleton" style={{ height: 250 }} />;
  return (
    <>
      <div className="stats-grid">
        <Stat
          icon={HardDrive}
          value={quota ? bytes(Number(quota.usage || 0)) : 'Unavailable'}
          label="Drive storage used"
        />
        <Stat
          icon={Images}
          value={data.totalMedia}
          label={`${data.photos} photos · ${data.videos} videos`}
        />
        <Stat icon={Users} value={data.users.length} label="Registered users" />
        <Stat icon={ScanFace} value={data.faces} label={`${data.people} people identified`} />
      </div>
      <section className="panel">
        <div className="section-heading">
          <h2>Storage by adventure</h2>
          <span>
            {quota?.limit
              ? `${bytes(Number(quota.limit) - Number(quota.usage || 0))} available`
              : 'Quota not reported'}
          </span>
        </div>
        {data.trips.map((t) => (
          <div className="quota-row" key={t._id}>
            <div>
              <strong>{t.name}</strong>
              <span>
                {bytes(t.usedBytes)} / {bytes(t.quotaBytes)}
              </span>
            </div>
            <progress max={t.quotaBytes} value={t.usedBytes} />
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                const raw = prompt('Trip quota in GiB', String(t.quotaBytes / 1024 ** 3));
                if (!raw) return;
                const quotaBytes = Number(raw) * 1024 ** 3;
                try {
                  await api('admin/quota', 'PATCH', { tripId: t._id, quotaBytes });
                  setData({
                    ...data,
                    trips: data.trips.map((x) => (x._id === t._id ? { ...x, quotaBytes } : x)),
                  });
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              Set quota
            </Button>
          </div>
        ))}
      </section>
      {!storageOnly && (
        <>
          <div className="two-columns">
            <section className="panel">
              <div className="section-heading">
                <h2>Face processing</h2>
                <Link href="/admin/ai">Open processor</Link>
              </div>
              <p>{data.activeDevices.length} active devices</p>
              {data.jobs.map((j) => (
                <div className="data-row" key={j._id}>
                  <span>{j._id}</span>
                  <strong>{j.count}</strong>
                </div>
              ))}
              <Button
                variant="outline"
                onClick={() => {
                  void api('admin/retry', 'POST', {})
                    .then(() => notify('Eligible failed jobs returned to queue.'))
                    .catch((e) => notify(e.message));
                }}
              >
                Retry failed jobs
              </Button>
            </section>
            <section className="panel">
              <h2>Cloud controls</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void api<{ released: number; more: boolean }>('admin/reconcile', 'POST', {})
                    .then((r) =>
                      notify(
                        `${r.released} expired upload reservations released.${r.more ? ' Run again for remaining records.' : ''}`,
                      ),
                    )
                    .catch((e) => notify(e.message));
                }}
              >
                Release expired reservations
              </Button>
              <label className="consent-row">
                Face similarity threshold
                <input
                  type="number"
                  min="0.4"
                  max="0.95"
                  step="0.01"
                  defaultValue={data.settings?.threshold || 0.65}
                  style={{ width: 110 }}
                  onBlur={(e) => {
                    const threshold = Number(e.target.value);
                    void api('admin/settings', 'PATCH', { threshold })
                      .then(() => notify('Matching threshold updated.'))
                      .catch((e) => notify(e.message));
                  }}
                />
              </label>
              <label className="consent-row">
                Allow uploads
                <input
                  type="checkbox"
                  checked={data.settings?.uploadsEnabled !== false}
                  onChange={(e) => void setting('uploadsEnabled', e.target.checked)}
                />
              </label>
              <label className="consent-row">
                Allow AI processing
                <input
                  type="checkbox"
                  checked={data.settings?.aiEnabled !== false}
                  onChange={(e) => void setting('aiEnabled', e.target.checked)}
                />
              </label>
              <p className="muted">
                Disabling processing stops new job acquisition. Active jobs may finish.
              </p>
            </section>
          </div>
          <section className="panel">
            <h2>Registered users</h2>
            {data.users.map((u) => (
              <div key={u._id} className="member-row">
                <UserAvatar name={u.name} image={u.image} />
                <div className="grow">
                  <strong>{u.name}</strong>
                  <p>{u.email}</p>
                </div>
                <span className="badge">{u.role}</span>
                {u.role !== 'Owner' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void api('admin/user', 'PATCH', { userId: u._id, disabled: !u.disabled })
                        .then(() => {
                          setData({
                            ...data,
                            users: data.users.map((x) =>
                              x._id === u._id ? { ...x, disabled: !u.disabled } : x,
                            ),
                          });
                        })
                        .catch((e) => notify(e.message));
                    }}
                  >
                    {u.disabled ? 'Enable' : 'Restrict'}
                  </Button>
                )}
              </div>
            ))}
          </section>
          <section className="panel">
            <h2>Recent activity</h2>
            {data.activity.map((a) => (
              <div className="data-row" key={a._id}>
                <span>{a.action}</span>
                <time>{new Date(a.createdAt).toLocaleString()}</time>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}
