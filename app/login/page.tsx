'use client';
import { signIn } from 'next-auth/react';
import Link from 'next/link';
import { Cloud, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
export default function Login() {
  return (
    <main className="login-page">
      <Link className="brand" href="/">
        <span className="brand-icon">
          <Cloud />
        </span>
        SaiCloud <em>AI</em>
      </Link>
      <section className="login-card">
        <LockKeyhole className="login-lock" size={30} />
        <span className="eyebrow">YOUR PRIVATE CLOUD</span>
        <h1>
          Good memories.
          <br />
          Great company.
        </h1>
        <p>
          Open a shared trip invitation to join with your Google account, or sign in to your
          existing cloud.
        </p>
        <Button
          onClick={() => {
            const callbackUrl = sessionStorage.getItem('inviteReturn') || '/dashboard';
            void signIn('google', { callbackUrl });
          }}
        >
          Continue with Google
        </Button>
        <div className="notice">
          Invitation-only access. Google sign-in does not connect your personal Drive or use your
          storage.
        </div>
        <Link href="/">Back to SaiCloud</Link>
      </section>
    </main>
  );
}
