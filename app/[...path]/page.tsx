import Workspace from '@/components/workspace';
import { notFound } from 'next/navigation';
export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path;
  if (
    ![
      'dashboard',
      'trips',
      'gallery',
      'recent',
      'favourites',
      'downloads',
      'trash',
      'settings',
      'admin',
      'people',
      'uploads',
      'invite',
    ].includes(path[0])
  )
    notFound();
  return <Workspace path={path} />;
}
