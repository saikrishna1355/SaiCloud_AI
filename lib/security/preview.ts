import { transferToken } from './transfer';

// Request-scoped only: never share one member's signed URLs with another account.
export function previewSigner(userId: string) {
  const urls = new Map<string, Promise<string>>();
  return (media: { _id: string; tripId: string; thumbnailId?: string }) => {
    const operation = media.thumbnailId ? 'thumbnail' : 'original';
    const key = `${media.tripId}:${media._id}:${operation}`;
    if (!urls.has(key))
      urls.set(
        key,
        transferToken({
          sub: userId,
          tripId: media.tripId,
          fileId: media._id,
          operation,
        }).then((token) => `${process.env.CLOUDFLARE_WORKER_URL}/media?token=${token}`),
      );
    return urls.get(key)!;
  };
}
