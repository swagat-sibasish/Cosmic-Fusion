import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeededRandom, hashSeed } from './universeMap/random.js';
import {
  DEFAULT_STAR_SYSTEM_SEED,
  GENERATED_SYSTEM_COUNT,
  MAP_COORDINATE_SYSTEM,
  MAP_RADIUS,
  generateStarSystems,
} from './universeMap/distribution.js';

test('seeded random sequences are reproducible and stay in [0, 1)', () => {
  const first = createSeededRandom('same seed');
  const second = createSeededRandom('same seed');
  const values = Array.from({ length: 100 }, () => first());
  assert.deepEqual(values, Array.from({ length: 100 }, () => second()));
  assert.ok(values.every(value => Number.isFinite(value) && value >= 0 && value < 1));
  assert.notEqual(hashSeed('same seed'), hashSeed('another seed'));
});

test('same map seed produces identical star systems', () => {
  const options = { seed: 'reproducible-map', count: 250 };
  assert.deepEqual(generateStarSystems(options), generateStarSystems(options));
});

test('different map seeds change generated systems but keep the Sol anchor', () => {
  const first = generateStarSystems({ seed: 'map-a', count: 20 });
  const second = generateStarSystems({ seed: 'map-b', count: 20 });
  assert.deepEqual(first[0], second[0]);
  assert.notDeepEqual(first.slice(1), second.slice(1));
});

test('Sol is the unique special origin record and generated systems are labeled simulated', () => {
  const systems = generateStarSystems({ seed: DEFAULT_STAR_SYSTEM_SEED, count: 12 });
  const sol = systems[0];
  assert.equal(systems.length, 13);
  assert.equal(sol.id, 'sol');
  assert.equal(sol.name, 'Sol');
  assert.equal(sol.kind, 'home-system');
  assert.deepEqual(sol.coordinates, [0, 0, 0]);
  assert.equal(sol.isSol, true);
  assert.equal(sol.isSimulated, false);
  assert.equal(sol.provenance, 'existing-solar-system-simulation');
  assert.equal(systems.filter(system => system.isSol).length, 1);
  assert.ok(systems.slice(1).every(system => system.isSimulated && system.provenance === 'procedural-illustration'));
});

test('generated IDs and names are unique and every record has valid finite map metadata', () => {
  const systems = generateStarSystems({ seed: 42, count: GENERATED_SYSTEM_COUNT });
  assert.equal(new Set(systems.map(system => system.id)).size, systems.length);
  assert.equal(new Set(systems.map(system => system.name)).size, systems.length);
  for (const system of systems) {
    assert.equal(typeof system.id, 'string');
    assert.ok(system.id.length > 0);
    assert.equal(typeof system.name, 'string');
    assert.ok(system.name.length > 0);
    assert.equal(system.coordinateSystem, MAP_COORDINATE_SYSTEM);
    assert.equal(system.coordinates.length, 3);
    assert.ok(system.coordinates.every(Number.isFinite));
    assert.ok(Math.hypot(...system.coordinates) <= MAP_RADIUS + 1e-9);
    if (!system.isSol) {
      assert.ok(['M', 'K', 'G', 'F', 'A'].includes(system.stellarClass));
      assert.ok(Number.isInteger(system.planetCount) && system.planetCount >= 0 && system.planetCount <= 8);
      assert.equal(system.isSimulated, true);
      assert.ok(['number', 'string'].includes(typeof system.seed));
      if (typeof system.seed === 'number') assert.ok(Number.isFinite(system.seed));
    }
  }
});

test('invalid counts and seeds are rejected before generation', () => {
  assert.throws(() => generateStarSystems({ count: -1 }), RangeError);
  assert.throws(() => generateStarSystems({ count: 1.5 }), RangeError);
  assert.throws(() => generateStarSystems({ count: 100_001 }), RangeError);
  assert.throws(() => generateStarSystems({ seed: Number.POSITIVE_INFINITY }), TypeError);
  assert.throws(() => generateStarSystems({ seed: '' }), TypeError);
  assert.throws(() => generateStarSystems({ seed: null }), TypeError);
});

test('zero generated systems still returns the Sol anchor', () => {
  const systems = generateStarSystems({ count: 0 });
  assert.equal(systems.length, 1);
  assert.equal(systems[0].id, 'sol');
});
