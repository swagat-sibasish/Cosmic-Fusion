import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { UniverseMap } from './UniverseMap.js';
import { generateStarSystems } from './universeMap/distribution.js';

const records = [
  {
    id: 'sol', name: 'Sol', kind: 'home-system', coordinates: [0, 0, 0],
    coordinateSystem: 'universe-x-local-map-units', isSol: true, isSimulated: false,
    provenance: 'existing-solar-system-simulation',
  },
  {
    id: 'sim-test-00001', name: 'Simulated System 00001', kind: 'generated-star-system', coordinates: [4, 0, 0],
    coordinateSystem: 'universe-x-local-map-units', isSol: false, isSimulated: true,
    provenance: 'procedural-illustration', stellarClass: 'G', planetCount: 3, seed: 'test',
  },
];

test('UniverseMap batches all records into one THREE.Points object', () => {
  const scene = new THREE.Scene();
  const map = new UniverseMap(scene, generateStarSystems({ seed: 'batch-test', count: 1000 }));
  assert.ok(map.points.isPoints);
  assert.ok(map.geometry.isBufferGeometry);
  assert.ok(map.material.isShaderMaterial);
  assert.equal(map.group.children.length, 1);
  assert.equal(map.geometry.getAttribute('position').count, 1001);
  assert.equal(map.geometry.getAttribute('color').count, 1001);
  assert.equal(map.geometry.getAttribute('size').count, 1001);
  assert.equal(map.points.userData.provenance.includes('simulated'), true);
  map.dispose();
});

test('balanced and high quality configure point detail without dropping selectable records', () => {
  const map = new UniverseMap(new THREE.Scene(), generateStarSystems({ count: 40 }), { quality: 'balanced' });
  assert.equal(map.quality, 'balanced');
  assert.equal(map.geometry.getAttribute('position').count, 41);
  const balancedScale = map.material.uniforms.pointScale.value;
  const balancedCap = map.material.uniforms.maxPointSize.value;
  map.setQuality('high');
  assert.equal(map.quality, 'high');
  assert.ok(map.material.uniforms.pointScale.value > balancedScale);
  assert.ok(map.material.uniforms.maxPointSize.value > balancedCap);
  assert.equal(map.geometry.getAttribute('position').count, 41);
  assert.throws(() => map.setQuality('ultra'), RangeError);
  map.dispose();
});

test('visibility is isolated to the map group and hiding clears its selection', () => {
  const scene = new THREE.Scene();
  const otherGroup = new THREE.Group();
  otherGroup.visible = true;
  scene.add(otherGroup);
  const map = new UniverseMap(scene, records);
  assert.equal(map.group.visible, false);
  assert.equal(map.setVisible(true), true);
  assert.equal(map.selectById('sim-test-00001'), records[1]);
  assert.equal(map.group.visible, true);
  assert.equal(otherGroup.visible, true);
  assert.equal(map.setVisible(false), false);
  assert.equal(map.selectedIndex, -1);
  assert.equal(otherGroup.visible, true);
  map.dispose();
});

test('ray picking returns the exact Stage 1 system record and updates selection', () => {
  const scene = new THREE.Scene();
  const map = new UniverseMap(scene, records);
  map.setVisible(true);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(4, 0, 12);
  camera.lookAt(4, 0, 0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.1;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const selected = map.pick(raycaster);
  assert.strictEqual(selected, records[1]);
  assert.equal(selected.isSimulated, true);
  assert.equal(selected.provenance, 'procedural-illustration');
  assert.equal(map.selectedIndex, 1);
  assert.equal(map.geometry.getAttribute('selected').getX(1), 1);
  assert.equal(map.selectById('missing'), null);
  assert.equal(map.selectById('sol'), records[0]);
  assert.equal(map.geometry.getAttribute('selected').getX(1), 0);
  assert.equal(map.geometry.getAttribute('selected').getX(0), 1);
  map.dispose();
});

test('point picking prefers the closest screen-space star over a foreground tolerance neighbor', () => {
  const scene = new THREE.Scene();
  const target = { ...records[0], id: 'target', coordinates: [0, 0, 0] };
  const foreground = { ...records[1], id: 'foreground', coordinates: [0.5, 0, 4] };
  const map = new UniverseMap(scene, [target, foreground]);
  map.setVisible(true);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 0, 12);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 1;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  assert.equal(map.pick(raycaster), target, 'The point centered under the pointer must win over a closer but offset point');
  assert.equal(map.hoveredIndex, -1);
  map.dispose();
});

test('hover resolves the exact point metadata and clears its highlight on empty space', () => {
  const scene = new THREE.Scene();
  const map = new UniverseMap(scene, records);
  map.setVisible(true);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(4, 0, 12);
  camera.lookAt(4, 0, 0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.1;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  assert.strictEqual(map.hover(raycaster), records[1]);
  assert.equal(map.hoveredIndex, 1);
  assert.equal(map.geometry.getAttribute('hovered').getX(1), 1);
  raycaster.setFromCamera(new THREE.Vector2(0.85, 0.85), camera);
  assert.equal(map.hover(raycaster), null);
  assert.equal(map.hoveredIndex, -1);
  assert.equal(map.geometry.getAttribute('hovered').getX(1), 0);
  map.dispose();
});

test('dispose releases owned resources and removes only the map group', () => {
  const scene = new THREE.Scene();
  const otherGroup = new THREE.Group();
  scene.add(otherGroup);
  const map = new UniverseMap(scene, records);
  let geometryDisposed = 0;
  let materialDisposed = 0;
  map.geometry.addEventListener('dispose', () => geometryDisposed++);
  map.material.addEventListener('dispose', () => materialDisposed++);
  assert.equal(scene.children.includes(map.group), true);
  map.dispose();
  map.dispose();
  assert.equal(scene.children.includes(map.group), false);
  assert.equal(scene.children.includes(otherGroup), true);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.equal(map.disposed, true);
  assert.equal(map.selectById('sol'), null);
  assert.equal(map.setVisible(true), false);
});

test('invalid records are rejected rather than creating malformed point buffers', () => {
  assert.throws(() => new UniverseMap(new THREE.Scene(), [{ ...records[0], coordinates: [0, NaN, 0] }]), TypeError);
  assert.throws(() => new UniverseMap(new THREE.Scene(), [records[0], records[0]]), /Duplicate star-system id/);
  assert.throws(() => new UniverseMap(new THREE.Scene(), records, { quality: 'ultra' }), RangeError);
});
