import Workspace from '@/components/workspace';
import InviteLanding from '@/components/invite-landing';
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
  if (path[0] === 'invite' && path[1]) return <InviteLanding token={path[1]} />;
  return <Workspace path={path} />;
}
