/** Convert a supported seed into a stable 32-bit value. */
export function hashSeed(seed) {
  if (typeof seed !== 'string' && typeof seed !== 'number') {
    throw new TypeError('Seed must be a string or a finite number.');
  }
  if (typeof seed === 'number' && !Number.isFinite(seed)) {
    throw new TypeError('Numeric seed must be finite.');
  }
  if (typeof seed === 'string' && seed.length === 0) {
    throw new TypeError('String seed must not be empty.');
  }

  const value = String(seed);
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Create a deterministic pseudo-random number source.
 * Each call returns a value in [0, 1); equal seeds produce equal sequences.
 */
export function createSeededRandom(seed) {
  let state = hashSeed(seed);
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
