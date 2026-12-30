import * as THREE from 'three';
import { generateStarSystems } from './universeMap/distribution.js';

const QUALITY = Object.freeze({
  balanced: Object.freeze({ pointScale: 0.82, maxPointSize: 3.2, pixelRatioCap: 1 }),
  high: Object.freeze({ pointScale: 1.12, maxPointSize: 6, pixelRatioCap: 2 }),
});

const CLASS_COLORS = Object.freeze({
  M: [1, 0.48, 0.31],
  K: [1, 0.68, 0.39],
  G: [1, 0.84, 0.57],
  F: [0.8, 0.87, 1],
  A: [0.56, 0.71, 1],
});
const SOL_COLOR = [1, 0.91, 0.66];

function validateSystems(systems) {
  if (!Array.isArray(systems)) throw new TypeError('systems must be an array of star-system records.');
  const ids = new Set();
  for (const system of systems) {
    if (!system || typeof system.id !== 'string' || system.id.length === 0) {
      throw new TypeError('Each star-system record must have a non-empty string id.');
    }
    if (ids.has(system.id)) throw new Error(`Duplicate star-system id: ${system.id}`);
    ids.add(system.id);
    if (!Array.isArray(system.coordinates) || system.coordinates.length !== 3 || !system.coordinates.every(Number.isFinite)) {
      throw new TypeError(`Star system ${system.id} must have three finite coordinates.`);
    }
    if (typeof system.isSimulated !== 'boolean' || typeof system.provenance !== 'string') {
      throw new TypeError(`Star system ${system.id} must identify its simulation status and provenance.`);
    }
  }
}

function makeStarAttributes(systems) {
  const positions = new Float32Array(systems.length * 3);
  const colors = new Float32Array(systems.length * 3);
  const sizes = new Float32Array(systems.length);
  const selected = new Float32Array(systems.length);
  const hovered = new Float32Array(systems.length);

  systems.forEach((system, index) => {
    positions.set(system.coordinates, index * 3);
    colors.set(system.isSol ? SOL_COLOR : CLASS_COLORS[system.stellarClass] || [0.88, 0.9, 1], index * 3);
    // Sol is a little brighter; generated points stay compact at map scale.
    sizes[index] = system.isSol ? 1.65 : 0.8 + (index % 4) * 0.12;
  });
  return { positions, colors, sizes, selected, hovered };
}

function nearestScreenPointHit(raycaster, points) {
  const hits = raycaster.intersectObject(points, false);
  let nearest = null;
  let nearestAngularOffset = Infinity;
  for (const hit of hits) {
    if (!Number.isInteger(hit.index) || !Number.isFinite(hit.distanceToRay)) continue;
    const angularOffset = hit.distanceToRay / Math.max(hit.distance, Number.EPSILON);
    if (angularOffset < nearestAngularOffset || (angularOffset === nearestAngularOffset && hit.distance < nearest.distance)) {
      nearest = hit;
      nearestAngularOffset = angularOffset;
    }
  }
  return nearest;
}

function createStarMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      pixelRatio: { value: 1 },
      pointScale: { value: QUALITY.high.pointScale },
      maxPointSize: { value: QUALITY.high.maxPointSize },
    },
    vertexShader: /* glsl */`
      attribute vec3 color;
      attribute float size;
      attribute float selected;
      attribute float hovered;
      uniform float pixelRatio;
      uniform float pointScale;
      uniform float maxPointSize;
      varying vec3 vColor;
      varying float vSelected;
      varying float vHovered;
      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        float distance = max(1.0, -viewPosition.z);
        float perspectiveScale = clamp(420.0 / distance, 0.72, 2.2);
        float selectedBoost = 1.0 + selected * 0.9;
        float hoverBoost = 1.0 + hovered * 0.55;
        gl_PointSize = clamp(size * pointScale * pixelRatio * perspectiveScale * selectedBoost * hoverBoost, 0.8, maxPointSize * pixelRatio);
        vColor = color;
        vSelected = selected;
        vHovered = hovered;
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vSelected;
      varying float vHovered;
      void main() {
        float radius = length(gl_PointCoord - 0.5) * 2.0;
        if (radius > 1.0) discard;
        float core = exp(-radius * radius * 9.0);
        float halo = exp(-radius * radius * 2.5) * 0.12;
        vec3 highlighted = mix(vec3(0.55, 0.83, 1.0), vec3(1.0, 0.91, 0.64), vSelected);
        vec3 color = mix(vColor, highlighted, max(vHovered * 0.88, vSelected * 0.75));
        float alpha = (core + halo) * (1.0 - smoothstep(0.78, 1.0, radius));
        gl_FragColor = vec4(color * (1.0 + vSelected * 0.6), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Batched point renderer for procedural UNIVERSE X star-system records.
 * The group starts hidden so its owner can show it without affecting other
 * scene groups. Records remain attached by point index for metadata picking.
 */
export class UniverseMap {
  constructor(scene, systems = generateStarSystems(), { quality = 'high' } = {}) {
    if (!scene?.isScene) throw new TypeError('UniverseMap requires a Three.js Scene.');
    validateSystems(systems);
    this.scene = scene;
    this.systems = systems.slice();
    this.indexById = new Map(this.systems.map((system, index) => [system.id, index]));
    this.selectedIndex = -1;
    this.hoveredIndex = -1;
    this.disposed = false;

    const attributes = makeStarAttributes(this.systems);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(attributes.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(attributes.colors, 3));
    this.geometry.setAttribute('size', new THREE.BufferAttribute(attributes.sizes, 1));
    this.geometry.setAttribute('selected', new THREE.BufferAttribute(attributes.selected, 1));
    this.geometry.setAttribute('hovered', new THREE.BufferAttribute(attributes.hovered, 1));
    this.geometry.computeBoundingSphere();

    this.material = createStarMaterial();
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'Universe X star systems (procedural map)';
    this.points.userData.provenance = 'Generated systems are simulated; Sol links to the existing Solar System simulation.';
    this.points.frustumCulled = true;

    this.group = new THREE.Group();
    this.group.name = 'UNIVERSE X Universe Map';
    this.group.visible = false;
    this.group.add(this.points);
    scene.add(this.group);
    this.setQuality(quality);
  }

  setQuality(quality) {
    if (this.disposed) return false;
    const settings = QUALITY[quality];
    if (!settings) throw new RangeError(`Unknown Universe Map quality: ${quality}`);
    this.quality = quality;
    this.material.uniforms.pointScale.value = settings.pointScale;
    this.material.uniforms.maxPointSize.value = settings.maxPointSize;
    const devicePixelRatio = globalThis.window?.devicePixelRatio || 1;
    this.material.uniforms.pixelRatio.value = Math.min(devicePixelRatio, settings.pixelRatioCap);
    return true;
  }

  setVisible(visible) {
    if (this.disposed) return false;
    this.group.visible = Boolean(visible);
    if (!this.group.visible) this.clearSelection();
    return this.group.visible;
  }

  selectById(id) {
    if (this.disposed) return null;
    const index = this.indexById.get(id);
    if (index === undefined) return null;
    this._setSelectedIndex(index);
    return this.systems[index];
  }

  /** Pick the closest point along a caller-configured THREE.Raycaster ray. */
  pick(raycaster) {
    if (this.disposed || !this.group.visible || typeof raycaster?.intersectObject !== 'function') return null;
    const hit = nearestScreenPointHit(raycaster, this.points);
    if (!hit || !Number.isInteger(hit.index)) return null;
    const system = this.systems[hit.index];
    if (!system) return null;
    this._setSelectedIndex(hit.index);
    return system;
  }

  /** Highlight the nearest point along a caller-configured ray without selecting it. */
  hover(raycaster) {
    if (this.disposed || !this.group.visible || typeof raycaster?.intersectObject !== 'function') {
      this._setHoveredIndex(-1);
      return null;
    }
    const hit = nearestScreenPointHit(raycaster, this.points);
    const index = hit && Number.isInteger(hit.index) && this.systems[hit.index] ? hit.index : -1;
    this._setHoveredIndex(index);
    return index < 0 ? null : this.systems[index];
  }

  clearHover() {
    if (this.disposed) return false;
    const hadHover = this.hoveredIndex >= 0;
    this._setHoveredIndex(-1);
    return hadHover;
  }

  clearSelection() {
    if (this.disposed || this.selectedIndex < 0) return false;
    this._setSelectedIndex(-1);
    return true;
  }

  _setSelectedIndex(index) {
    const attribute = this.geometry.getAttribute('selected');
    if (this.selectedIndex >= 0) attribute.setX(this.selectedIndex, 0);
    this.selectedIndex = index;
    if (index >= 0) attribute.setX(index, 1);
    attribute.needsUpdate = true;
  }

  _setHoveredIndex(index) {
    if (index === this.hoveredIndex) return;
    const attribute = this.geometry.getAttribute('hovered');
    if (this.hoveredIndex >= 0) attribute.setX(this.hoveredIndex, 0);
    this.hoveredIndex = index;
    if (index >= 0) attribute.setX(index, 1);
    attribute.needsUpdate = true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.group);
    this.group.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
    this.systems.length = 0;
    this.indexById.clear();
    this.selectedIndex = -1;
    this.hoveredIndex = -1;
  }
}
