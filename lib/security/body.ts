import { HttpError } from './errors';
export async function boundedBody(req: Pick<Request, 'headers' | 'body'>, max: number) {
  if (Number(req.headers.get('content-length')) > max)
    throw new HttpError(413, 'Request too large');
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    length += next.value.byteLength;
    if (length > max) {
      await reader.cancel();
      throw new HttpError(413, 'Request too large');
    }
    chunks.push(next.value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
