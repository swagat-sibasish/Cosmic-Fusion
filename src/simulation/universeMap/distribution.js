import { createSeededRandom, hashSeed } from './random.js';

export const DEFAULT_STAR_SYSTEM_SEED = 'universe-x-local-v1';
export const GENERATED_SYSTEM_COUNT = 10_000;
export const MAX_GENERATED_SYSTEM_COUNT = 100_000;
export const MAP_RADIUS = 1_000;
export const MAP_COORDINATE_SYSTEM = 'universe-x-local-map-units';

/**
 * Generate a stable, illustrative local star-system distribution.
 *
 * Coordinates are arbitrary map units in the UNIVERSE X local map coordinate
 * system. They are not light-years, parsecs, or measured astronomical values.
 * The generated count excludes the special Sol anchor, which is always first.
 */
export function generateStarSystems({ count = GENERATED_SYSTEM_COUNT, seed = DEFAULT_STAR_SYSTEM_SEED } = {}) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_GENERATED_SYSTEM_COUNT) {
    throw new RangeError(`count must be an integer from 0 to ${MAX_GENERATED_SYSTEM_COUNT}.`);
  }

  const random = createSeededRandom(seed);
  const seedId = hashSeed(seed).toString(16).padStart(8, '0');
  const systems = [{
    id: 'sol',
    name: 'Sol',
    kind: 'home-system',
    coordinates: Object.freeze([0, 0, 0]),
    coordinateSystem: MAP_COORDINATE_SYSTEM,
    isSol: true,
    isSimulated: false,
    provenance: 'existing-solar-system-simulation',
    description: 'The existing Cosmic Fusion Solar System simulation.',
  }];

  for (let index = 0; index < count; index++) {
    // A cube-root radial sample distributes points through the volume instead
    // of crowding most systems near the outer shell of the map.
    const radius = MAP_RADIUS * Math.cbrt(random());
    const azimuth = random() * Math.PI * 2;
    const vertical = random() * 2 - 1;
    const horizontal = Math.sqrt(1 - vertical * vertical);
    const coordinates = Object.freeze([
      radius * horizontal * Math.cos(azimuth),
      radius * vertical,
      radius * horizontal * Math.sin(azimuth),
    ]);
    const sequence = String(index + 1).padStart(5, '0');

    systems.push({
      id: `sim-${seedId}-${sequence}`,
      name: `Simulated System ${sequence}`,
      kind: 'generated-star-system',
      coordinates,
      coordinateSystem: MAP_COORDINATE_SYSTEM,
      isSol: false,
      isSimulated: true,
      provenance: 'procedural-illustration',
      stellarClass: ['M', 'K', 'G', 'F', 'A'][Math.floor(random() * 5)],
      planetCount: Math.floor(random() * 9),
      seed,
    });
  }

  return systems;
}
