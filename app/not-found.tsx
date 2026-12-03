import Link from 'next/link';
export default function NotFound() {
  return (
    <main className="error-page">
      <h1>This page isn’t here.</h1>
      <Link href="/dashboard">Return to your cloud</Link>
    </main>
  );
}
