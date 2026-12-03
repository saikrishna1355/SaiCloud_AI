export const MODEL_VERSION = 'human-3.3.6-faceres-v1';
export function cosine(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) return -1;
  let dot = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] ** 2;
    y += b[i] ** 2;
  }
  return x && y ? dot / Math.sqrt(x * y) : -1;
}
export function nearest(
  embedding: number[],
  people: { _id: string; centroid: number[] }[],
  threshold: number,
) {
  let best: null | string = null,
    score = threshold;
  for (const p of people) {
    const s = cosine(embedding, p.centroid);
    if (s >= score) {
      best = p._id;
      score = s;
    }
  }
  return best;
}
