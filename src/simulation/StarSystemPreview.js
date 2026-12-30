import * as THREE from 'three';
import { createSeededRandom, hashSeed } from './universeMap/random.js';

const PALETTES = Object.freeze([
  { type: 'rocky', color: 0xb86b50, radius: 0.7 },
  { type: 'ocean', color: 0x398dc2, radius: 0.95 },
  { type: 'desert', color: 0xc9945d, radius: 0.8 },
  { type: 'gas giant', color: 0xd2a76f, radius: 1.8 },
  { type: 'ice giant', color: 0x71b8c9, radius: 1.35 },
  { type: 'volcanic', color: 0xa94e41, radius: 0.75 },
]);

/**
 * Make stable, fictional system data from a Stage 1 star record. Distances and
 * sizes below are preview units, not measured astronomical values.
 */
export function generatePreviewSystem(star) {
  if (!star || typeof star.id !== 'string' || !star.id) throw new TypeError('A star-system record with an id is required.');
  const random = createSeededRandom(`${star.seed ?? 'universe-x-preview-v1'}:${star.id}:planetary-preview`);
  const count = Math.max(3, Math.min(8, Number.isInteger(star.planetCount) ? star.planetCount : 4));
  const starClasses = { M: 'Cool red dwarf', K: 'Orange dwarf', G: 'Yellow dwarf', F: 'White star', A: 'Blue white star' };
  const planets = [];
  let orbitRadius = 5.5;
  for (let index = 0; index < count; index++) {
    const palette = PALETTES[Math.floor(random() * PALETTES.length)];
    const radius = palette.radius * (0.82 + random() * 0.34);
    const moons = (index === 1 || (index > 2 && random() > 0.6)) ? 1 + Math.floor(random() * 2) : 0;
    planets.push(Object.freeze({
      id: `${star.id}-planet-${String(index + 1).padStart(2, '0')}`,
      name: `World ${String.fromCharCode(65 + index)}`,
      type: palette.type,
      color: palette.color,
      radius,
      orbitRadius,
      orbitalPeriod: Number((2.4 + index * 1.85 + random() * 1.4).toFixed(2)),
      rotationPeriod: Number((0.45 + random() * 3.5).toFixed(2)),
      moons,
      isSimulated: true,
      provenance: 'procedural-illustration',
    }));
    orbitRadius += radius * 1.8 + 3.2 + random() * 1.5;
  }
  const moonCount = planets.reduce((total, planet) => total + planet.moons, 0);
  return Object.freeze({
    id: star.id,
    name: star.name,
    seed: hashSeed(`${star.seed ?? 'universe-x-preview-v1'}:${star.id}`),
    stellarClass: star.stellarClass || 'G',
    stellarDescription: starClasses[star.stellarClass] || 'Illustrative star',
    planets: Object.freeze(planets),
    planetCount: planets.length,
    moonCount,
    isSimulated: true,
    provenance: 'procedural-illustration',
    disclaimer: 'Fictional illustrative simulation; not verified astronomical observations.',
  });
}

/** One disposable, animated Three.js preview using the App's shared render loop. */
export class StarSystemPreview {
  constructor(scene, star) {
    if (!scene?.isScene) throw new TypeError('StarSystemPreview requires a Three.js Scene.');
    this.scene = scene;
    this.star = star;
    this.data = generatePreviewSystem(star);
    this.disposed = false;
    this.resources = new Set();
    this.pickTargets = [];
    this.planetMeshes = new Map();
    this.group = new THREE.Group();
    this.group.name = `Illustrative planetary system ${star.id}`;
    this.group.userData = { isSimulated: true, provenance: this.data.provenance, starId: star.id };
    this._build();
    scene.add(this.group);
  }

  _own(resource) { this.resources.add(resource); return resource; }
  _sphere(radius, widthSegments = 24, heightSegments = 16) {
    return this._own(new THREE.SphereGeometry(radius, widthSegments, heightSegments));
  }
  _material(options) { return this._own(new THREE.MeshStandardMaterial(options)); }

  _build() {
    const starColor = ({ M: 0xff704d, K: 0xffad68, G: 0xffdf9a, F: 0xdde7ff, A: 0x9ebcff })[this.data.stellarClass] || 0xffdf9a;
    const star = new THREE.Mesh(this._sphere(2.3, 32, 20), this._own(new THREE.MeshBasicMaterial({ color: starColor })));
    star.name = 'Illustrative central star';
    const glow = new THREE.Mesh(this._sphere(3.4, 24, 16), this._own(new THREE.MeshBasicMaterial({ color: starColor, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false })));
    this.group.add(star, glow);
    const light = new THREE.PointLight(starColor, 85, 180, 1.35);
    this.group.add(light);

    const backgroundRandom = createSeededRandom(`${this.data.seed}:background`);
    const backgroundPositions = new Float32Array(720 * 3);
    for (let index = 0; index < 720; index++) {
      const theta = backgroundRandom() * Math.PI * 2;
      const y = backgroundRandom() * 2 - 1;
      const radius = 110 + backgroundRandom() * 80;
      const planar = Math.sqrt(1 - y * y);
      backgroundPositions.set([radius * planar * Math.cos(theta), radius * y, radius * planar * Math.sin(theta)], index * 3);
    }
    const starfieldGeometry = this._own(new THREE.BufferGeometry());
    starfieldGeometry.setAttribute('position', new THREE.BufferAttribute(backgroundPositions, 3));
    const starfield = new THREE.Points(starfieldGeometry, this._own(new THREE.PointsMaterial({ color: 0xaec7e8, size: 0.48, transparent: true, opacity: 0.72, sizeAttenuation: true })));
    starfield.name = 'Illustrative preview starfield';
    this.group.add(starfield);

    this.data.planets.forEach((planet, index) => {
      const orbit = new THREE.Group();
      orbit.name = `Orbit ${planet.id}`;
      orbit.rotation.y = backgroundRandom() * Math.PI * 2;
      orbit.userData.angularSpeed = (0.22 / Math.sqrt(planet.orbitalPeriod)) * (index % 2 ? -1 : 1);
      this.group.add(orbit);
      const pathGeometry = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 96 }, (_, sample) => {
        const angle = sample / 96 * Math.PI * 2;
        return new THREE.Vector3(Math.cos(angle) * planet.orbitRadius, 0, Math.sin(angle) * planet.orbitRadius);
      }));
      this._own(pathGeometry);
      const path = new THREE.LineLoop(pathGeometry, this._own(new THREE.LineBasicMaterial({ color: 0x8da2bc, transparent: true, opacity: 0.25 })));
      this.group.add(path);
      const pivot = new THREE.Group();
      pivot.position.x = planet.orbitRadius;
      orbit.add(pivot);
      const surface = this._material({ color: planet.color, roughness: planet.type.includes('gas') ? 0.72 : 0.88, metalness: planet.type === 'volcanic' ? 0.16 : 0.02 });
      const mesh = new THREE.Mesh(this._sphere(planet.radius), surface);
      mesh.name = planet.name;
      mesh.userData.planetId = planet.id;
      mesh.userData.provenance = planet.provenance;
      mesh.userData.isSimulated = true;
      pivot.add(mesh);
      this.pickTargets.push(mesh);
      this.planetMeshes.set(planet.id, mesh);
      pivot.userData.rotationSpeed = 0.18 / planet.rotationPeriod;
      orbit.userData.planetPivot = pivot;

      if (planet.type === 'ocean' || planet.type === 'ice giant') {
        const atmosphere = new THREE.Mesh(this._sphere(planet.radius * 1.1), this._own(new THREE.MeshBasicMaterial({ color: planet.color, transparent: true, opacity: 0.11, side: THREE.BackSide, depthWrite: false })));
        mesh.add(atmosphere);
      }
      if (planet.moons) this._addMoons(pivot, planet, backgroundRandom);
    });

    if (this.data.planets.length >= 4) this._addBelt();
  }

  _addMoons(parent, planet, random) {
    const moonGroup = new THREE.Group();
    moonGroup.userData.angularSpeed = 0.7 / Math.sqrt(planet.radius);
    parent.add(moonGroup);
    for (let index = 0; index < planet.moons; index++) {
      const radius = planet.radius * (0.16 + index * 0.045);
      const distance = planet.radius * (1.8 + index * 0.75);
      const moon = new THREE.Mesh(this._sphere(radius, 12, 8), this._material({ color: index ? 0xaaaec0 : 0xcac4b9, roughness: 0.95 }));
      const angle = index * 2.4 + random() * 0.4;
      moon.position.set(Math.cos(angle) * distance, Math.sin(angle * 0.65) * distance * 0.18, Math.sin(angle) * distance);
      moonGroup.add(moon);
    }
    parent.userData.moonGroup = moonGroup;
  }

  _addBelt() {
    const count = 180;
    const geometry = this._own(new THREE.DodecahedronGeometry(0.16, 0));
    const material = this._material({ color: 0x9a8872, roughness: 1 });
    const belt = new THREE.InstancedMesh(geometry, material, count);
    belt.name = 'Illustrative asteroid belt';
    const random = createSeededRandom(`${this.data.seed}:belt`);
    const dummy = new THREE.Object3D();
    const radius = this.data.planets[Math.floor(this.data.planets.length / 2)]?.orbitRadius || 20;
    for (let index = 0; index < count; index++) {
      const angle = random() * Math.PI * 2;
      const distance = radius + (random() - 0.5) * 3.5;
      dummy.position.set(Math.cos(angle) * distance, (random() - 0.5) * 0.65, Math.sin(angle) * distance);
      const scale = 0.25 + random() * 1.2;
      dummy.scale.setScalar(scale);
      dummy.rotation.set(random() * 3, random() * 3, random() * 3);
      dummy.updateMatrix(); belt.setMatrixAt(index, dummy.matrix);
    }
    belt.instanceMatrix.needsUpdate = true;
    belt.userData.angularSpeed = 0.018;
    this.group.add(belt);
  }

  selectPlanetById(id) {
    if (this.disposed) return null;
    return this.data.planets.find(planet => planet.id === id) || null;
  }

  pick(raycaster) {
    if (this.disposed || typeof raycaster?.intersectObjects !== 'function') return null;
    const hit = raycaster.intersectObjects(this.pickTargets, false)[0];
    if (!hit) return null;
    return { planet: this.selectPlanetById(hit.object.userData.planetId), object: hit.object, point: hit.point.clone() };
  }

  update(dt) {
    if (this.disposed || !Number.isFinite(dt) || dt <= 0) return;
    for (const child of this.group.children) {
      if (child.userData.angularSpeed) child.rotation.y += child.userData.angularSpeed * dt;
      const pivot = child.userData.planetPivot;
      if (pivot?.userData.rotationSpeed) pivot.children[0].rotation.y += pivot.userData.rotationSpeed * dt;
      if (pivot?.userData.moonGroup) pivot.userData.moonGroup.rotation.y += pivot.userData.moonGroup.userData.angularSpeed * dt;
    }
    for (const mesh of this.planetMeshes.values()) mesh.rotation.y += 0.08 * dt;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.group);
    this.group.clear();
    for (const resource of this.resources) resource.dispose();
    this.resources.clear();
    this.pickTargets.length = 0;
    this.planetMeshes.clear();
  }
}
