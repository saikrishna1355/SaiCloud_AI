import Link from 'next/link';
import { Cloud, ShieldCheck, ScanFace, HardDrive, Images } from 'lucide-react';
import { Button } from '@/components/ui/button';
export default function Home() {
  return (
    <main className="landing">
      <nav>
        <Link className="brand" href="/">
          <span className="brand-icon">
            <Cloud />
          </span>
          SaiCloud <em>AI</em>
        </Link>
        <Button asChild variant="outline">
          <Link href="/login">Sign in</Link>
        </Button>
      </nav>
      <section className="hero">
        <span className="eyebrow">
          <span /> A private space for shared adventures
        </span>
        <h1>
          Every memory.
          <br />
          Everyone who
          <br />
          <span>made it matter.</span>
        </h1>
        <p>
          Your Memories. Your People. Your Cloud.
          <br />
          Bring your trip photos together, keep the originals, and find the people in every moment
          with AI that runs on your device.
        </p>
        <div className="hero-actions">
          <Button asChild>
            <Link href="/dashboard">Open your cloud</Link>
          </Button>
          <span>Invitation only. Private by design.</span>
        </div>
        <div className="hero-art">
          <div className="art-sky" />
          <div className="art-mountain back" />
          <div className="art-mountain front" />
          <div className="art-lake" />
          <div className="art-label">
            <Images size={18} /> A little further. A little closer together.
          </div>
        </div>
      </section>
      <section className="landing-features">
        {[
          [
            ShieldCheck,
            'Your circle, your memories',
            'Trip permissions keep each adventure within your invited group.',
          ],
          [
            ScanFace,
            'Find your people',
            'Optional face recognition runs locally in authorised browsers.',
          ],
          [
            HardDrive,
            'Keep every detail',
            'Original quality, stored privately in your connected Google Drive.',
          ],
        ].map(([Icon, title, text]) => {
          const I = Icon as typeof Cloud;
          return (
            <article key={String(title)}>
              <I />
              <h2>{String(title)}</h2>
              <p>{String(text)}</p>
            </article>
          );
        })}
      </section>
      <footer>
        SaiCloud AI <span>Built for the moments between destinations.</span>
      </footer>
    </main>
  );
}
