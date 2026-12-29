export const minSeed = 10000;
export const maxSeed = 99999;

export function freshSeed(used: Set<number>) {
  const size = maxSeed - minSeed + 1;
  const start = crypto.getRandomValues(new Uint32Array(1))[0] % size;
  for (let i = 0; i < size; i++) {
    const seed = minSeed + ((start + i) % size);
    if (!used.has(seed)) return seed;
  }
  throw Error("seed-full");
}
