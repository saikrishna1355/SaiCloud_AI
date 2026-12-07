export const MODEL_VERSION = 'human-3.3.6-faceres-v1';
export function unitEmbedding(embedding: number[]) {
  const length = Math.hypot(...embedding);
  if (!length || !Number.isFinite(length)) throw Error('Invalid face embedding');
  return embedding.map((value) => value / length);
}
export function updateFaceReference(
  person: { centroid: number[]; centroidSamples?: number },
  embedding: number[],
) {
  const next = unitEmbedding(embedding);
  const previous = person.centroidSamples ? person.centroid : unitEmbedding(person.centroid);
  if (previous.length !== next.length) throw Error('Incompatible face embeddings');
  const samples = person.centroidSamples || 1;
  return {
    centroid: previous.map((value, index) => (value * samples + next[index]) / (samples + 1)),
    centroidSamples: samples + 1,
  };
}
export function mergeFaceReferences(
  a: { centroid: number[]; centroidSamples?: number },
  b: { centroid: number[]; centroidSamples?: number },
) {
  const left = a.centroidSamples ? a.centroid : unitEmbedding(a.centroid);
  const right = b.centroidSamples ? b.centroid : unitEmbedding(b.centroid);
  if (left.length !== right.length) throw Error('Incompatible face embeddings');
  const n = a.centroidSamples || 1,
    m = b.centroidSamples || 1;
  return {
    centroid: left.map((value, i) => (value * n + right[i] * m) / (n + m)),
    centroidSamples: n + m,
  };
}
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
