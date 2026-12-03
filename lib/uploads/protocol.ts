import { confirmedOffset } from './validation';

export function acknowledgedOffset(response: Pick<Response, 'status' | 'headers'>, total: number) {
  if (response.status === 200) return total;
  if (response.status !== 202) throw Error(`Transfer failed (${response.status})`);
  const offset = confirmedOffset(response.headers.get('range'));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > total)
    throw Error('Invalid confirmed upload offset');
  return offset;
}
