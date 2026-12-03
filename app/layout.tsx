import type { Metadata } from 'next';
import './globals.css';
import { BackgroundAIProvider } from '@/components/background-ai';
export const metadata: Metadata = {
  title: 'SaiCloud AI · Your memories, together',
  description: 'Your Memories. Your People. Your Cloud. Private trip albums with local AI.',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <BackgroundAIProvider>{children}</BackgroundAIProvider>
      </body>
    </html>
  );
}
