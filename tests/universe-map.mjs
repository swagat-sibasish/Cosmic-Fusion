import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { UniverseMap } from '../src/simulation/UniverseMap.js';
import { generateStarSystems } from '../src/simulation/universeMap/distribution.js';
import { pointPickThresholdWorld } from '../src/simulation/universeMap/picking.js';

test('map picking tolerance follows CSS size, zoom and field of view', () => {
  const atDesktopSize = pointPickThresholdWorld(800, 42, 900, 8);
  const atHalfHeight = pointPickThresholdWorld(800, 42, 450, 8);
  const atCloserZoom = pointPickThresholdWorld(400, 42, 900, 8);
  const atNarrowerFov = pointPickThresholdWorld(800, 30, 900, 8);
  assert.ok(Math.abs(atHalfHeight - atDesktopSize * 2) < 1e-10, 'CSS height scales the world-space threshold inversely');
  assert.ok(Math.abs(atCloserZoom - atDesktopSize / 2) < 1e-10, 'Zoom distance scales the world-space threshold');
  assert.ok(atNarrowerFov < atDesktopSize, 'A narrower field of view uses a smaller world-space threshold');
  assert.equal(pointPickThresholdWorld(800, 42, 900, 8), atDesktopSize, 'Device pixel ratio does not enter CSS-pixel picking');
  assert.throws(() => pointPickThresholdWorld(0, 42, 900), RangeError);
  assert.throws(() => pointPickThresholdWorld(800, 180, 900), RangeError);
});

test('a 10,000-system batched map resolves exact metadata at portrait and desktop camera scales', () => {
  const systems = generateStarSystems({ count: 10_000, seed: 'universe-map-integration' });
  const scene = new THREE.Scene();
  const map = new UniverseMap(scene, systems, { quality: 'balanced' });
  map.setVisible(true);
  assert.equal(map.points.isPoints, true);
  assert.equal(map.geometry.getAttribute('position').count, 10_001);

  const selected = systems[7_321];
  for (const { width, height, distance } of [
    { width: 390, height: 720, distance: 800 },
    { width: 1280, height: 720, distance: 120 },
  ]) {
    const target = new THREE.Vector3(...selected.coordinates);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 5000);
    camera.position.copy(target).add(new THREE.Vector3(0, 0, distance));
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster();
    raycaster.params.Points.threshold = pointPickThresholdWorld(distance, camera.fov, height, 8);
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    assert.strictEqual(map.pick(raycaster), selected, `The point at screen center should map to its exact record at ${width}x${height}`);
    assert.equal(map.selectedIndex, 7_321);
  }
  map.dispose();
});

test('empty-space click rays leave point selection unchanged', () => {
  const systems = [
    { id: 'sol', name: 'Sol', coordinates: [0, 0, 0], isSol: true, isSimulated: false, provenance: 'existing-solar-system-simulation' },
    { id: 'sim-empty-test', name: 'Simulated System', coordinates: [100, 100, 100], isSol: false, isSimulated: true, provenance: 'procedural-illustration' },
  ];
  const scene = new THREE.Scene();
  const map = new UniverseMap(scene, systems);
  map.setVisible(true);
  map.selectById('sol');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1000);
  camera.position.set(0, 0, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = pointPickThresholdWorld(20, 42, 800, 8);
  raycaster.setFromCamera(new THREE.Vector2(0.9, 0.9), camera);
  assert.equal(map.pick(raycaster), null);
  assert.equal(map.selectedIndex, 0);
  map.dispose();
});
