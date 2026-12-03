'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import Link from 'next/link';
import { Cloud, Users } from 'lucide-react';
import { api } from '@/lib/uploads/client';
import { ApiError } from '@/lib/uploads/batch';
import { Button } from './ui/button';
export default function InviteLanding({ token }: { token: string }) {
  const router = useRouter(),
    [invite, setInvite] = useState<{ tripName: string; role: string; kind: string } | null>(null),
    [error, setError] = useState(''),
    [checking, setChecking] = useState(true);
  useEffect(() => {
    let live = true;
    const run = async () => {
      try {
        const prepared = await api<{ tripName: string; role: string; kind: string }>(
          'invitations/prepare',
          'POST',
          { token },
        );
        if (!live) return;
        setInvite(prepared);
        try {
          await api('me');
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            setChecking(false);
            return;
          }
          throw error;
        }
        const joined = await api<{ tripId: string }>(`invitations/${token}`, 'POST', {});
        if (live) {
          sessionStorage.removeItem('inviteReturn');
          router.replace(`/trips/${joined.tripId}`);
        }
      } catch (error) {
        if (live) {
          setError(error instanceof Error ? error.message : 'Invitation unavailable');
          setChecking(false);
        }
      }
    };
    void run();
    return () => {
      live = false;
    };
  }, [token, router]);
  return (
    <main className="login-page">
      <Link className="brand" href="/">
        <span className="brand-icon">
          <Cloud />
        </span>
        SaiCloud <em>AI</em>
      </Link>
      <section className="login-card">
        <Users className="login-lock" size={32} />
        <span className="eyebrow">YOU’RE INVITED</span>
        <h1>{invite?.tripName || 'Join the adventure'}</h1>
        {error ? (
          <div className="notice error-text" role="alert">
            {error}
          </div>
        ) : checking ? (
          <p>Checking your invitation and joining securely…</p>
        ) : (
          <>
            <p>
              Join as a <strong>{invite?.role}</strong>.{' '}
              {invite?.kind === 'link'
                ? 'Choose your Google account. Its verified email will be added to this trip automatically.'
                : 'Use the Google account this invitation was sent to.'}
            </p>
            <Button onClick={() => void signIn('google', { callbackUrl: `/invite/${token}` })}>
              Sign in with Google & join
            </Button>
            <p className="muted">
              Your personal Drive is not connected. Only this trip is shared with you.
            </p>
          </>
        )}
        <Link href="/dashboard">Go to your cloud</Link>
      </section>
    </main>
  );
}
