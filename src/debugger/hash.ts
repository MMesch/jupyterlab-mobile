/**
 * MurmurHash2, 32-bit, over the UTF-8 bytes of a string: the `Murmur2`
 * hashMethod that ipykernel and xeus-python announce in debugInfo. A cell's
 * source path is `tmpFilePrefix + murmur2(code, hashSeed) + tmpFileSuffix`.
 * MurmurHash2 is Austin Appleby's algorithm, in the public domain; this is
 * a fresh implementation of it.
 */
export function murmur2(text: string, seed: number): number {
  const data = new TextEncoder().encode(text);
  const m = 0x5bd1e995;
  const len = data.length;
  let h = (seed ^ len) >>> 0;
  const end = len & ~3;
  for (let i = 0; i < end; i += 4) {
    let k =
      data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
    k = Math.imul(k, m);
    k ^= k >>> 24;
    k = Math.imul(k, m);
    h = Math.imul(h, m) ^ k;
  }
  const rest = len & 3;
  if (rest) {
    let k = 0;
    if (rest === 3) {
      k ^= data[end + 2] << 16;
    }
    if (rest >= 2) {
      k ^= data[end + 1] << 8;
    }
    k ^= data[end];
    h ^= k;
    h = Math.imul(h, m);
  }
  h ^= h >>> 13;
  h = Math.imul(h, m);
  h ^= h >>> 15;
  return h >>> 0;
}

/** The path a kernel gives a cell's code (dumpCell), from debugInfo. */
export function cellPath(
  code: string,
  info: {
    hashSeed?: number;
    tmpFilePrefix?: string;
    tmpFileSuffix?: string;
    hashMethod?: string;
  },
): string | null {
  if (
    info.hashSeed === undefined ||
    info.tmpFilePrefix === undefined ||
    (info.hashMethod && info.hashMethod.toLowerCase() !== "murmur2")
  ) {
    return null;
  }
  return `${info.tmpFilePrefix}${murmur2(code, info.hashSeed)}${info.tmpFileSuffix ?? ""}`;
}
