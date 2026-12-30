import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateStarSystems } from './universeMap/distribution.js';
import { StarSystemPreview, generatePreviewSystem } from './StarSystemPreview.js';

const generatedStars = generateStarSystems({ count: 5, seed: 'preview-tests' }).slice(1);

test('preview generation is repeatable for a star and differs for other star IDs', () => {
  const first = generatePreviewSystem(generatedStars[0]);
  assert.deepEqual(generatePreviewSystem(generatedStars[0]), first);
  assert.notDeepEqual(generatePreviewSystem(generatedStars[1]).planets, first.planets);
  assert.ok(first.planets.length >= 3);
  assert.equal(first.isSimulated, true);
  assert.equal(first.provenance, 'procedural-illustration');
  assert.ok(first.planets.every(planet => planet.isSimulated && planet.provenance === 'procedural-illustration'));
  assert.ok(first.planets.every(planet => [planet.radius, planet.orbitRadius, planet.orbitalPeriod, planet.rotationPeriod].every(Number.isFinite)));
});

test('preview selection resolves exact planet metadata and animations update without an owned loop', () => {
  const scene = new THREE.Scene();
  const preview = new StarSystemPreview(scene, generatedStars[0]);
  const planet = preview.data.planets[0];
  const mesh = preview.planetMeshes.get(planet.id);
  assert.equal(preview.selectPlanetById(planet.id), planet);
  assert.equal(mesh.userData.provenance, 'procedural-illustration');
  preview.group.updateMatrixWorld(true);
  const planetPosition = mesh.getWorldPosition(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.copy(planetPosition).add(new THREE.Vector3(0, 0, 10));
  camera.lookAt(planetPosition);
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  assert.equal(preview.pick(raycaster).planet, planet, 'Ray picking must resolve the exact planet record');
  const priorRotation = preview.group.children.find(child => child.userData.planetPivot)?.rotation.y;
  preview.update(0.1);
  assert.notEqual(preview.group.children.find(child => child.userData.planetPivot)?.rotation.y, priorRotation);
  assert.equal(preview.group.parent, scene);
  preview.dispose();
});

test('preview disposal removes its scene group and releases each owned resource once', () => {
  const scene = new THREE.Scene();
  const preview = new StarSystemPreview(scene, generatedStars[0]);
  const resources = [...preview.resources];
  const calls = new Map(resources.map(resource => {
    const dispose = resource.dispose.bind(resource);
    let count = 0;
    resource.dispose = () => { count++; dispose(); };
    return [resource, () => count];
  }));
  preview.dispose();
  preview.dispose();
  assert.equal(preview.group.parent, null);
  assert.equal(preview.resources.size, 0);
  assert.ok([...calls.values()].every(count => count() === 1));
  assert.equal(preview.selectPlanetById(generatedStars[0].id), null);
});
