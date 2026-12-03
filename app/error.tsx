'use client';
import { Button } from '@/components/ui/button';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="error-page">
      <h1>Something interrupted your cloud.</h1>
      <p>Your originals remain in Google Drive. Please try again.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
