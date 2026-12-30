import { escape } from './dataFormatting.js';
import { icon } from './icons.js';

/** HTML content for the generated-system information panel. */
export function starSystemPanel(system, selectedPlanet = null) {
  if (!system?.isSimulated || system.provenance !== 'procedural-illustration') {
    throw new TypeError('StarSystemPanel only displays procedurally simulated systems.');
  }
  const selected = selectedPlanet && system.planets.find(planet => planet.id === selectedPlanet.id);
  const name = escape(system.name);
  const id = escape(system.id);
  const planetDetails = selected
    ? `<div class="system-planet-detail"><span class="eyebrow">SELECTED WORLD</span><h2>${escape(selected.name)}</h2><p>${escape(selected.type)} · illustrative preview body</p><div class="system-metrics"><div><strong>${selected.radius.toFixed(2)}</strong><span>PREVIEW RADIUS</span></div><div><strong>${selected.orbitRadius.toFixed(2)}</strong><span>PREVIEW ORBIT</span></div><div><strong>${selected.orbitalPeriod.toFixed(2)}</strong><span>ORBIT PERIOD</span></div></div><p class="system-moon-count">${selected.moons} illustrative moon${selected.moons === 1 ? '' : 's'} · rotation period ${selected.rotationPeriod.toFixed(2)} preview days</p><button class="secondary-button" data-action="focus-system-star">${icon('target')} Focus central star</button></div>`
    : `<div class="system-planet-detail"><span class="eyebrow">PLANET SELECTION</span><p>Select a world in the scene to inspect its illustrative properties.</p></div>`;
  return `<div class="panel-eyebrow"><span class="status-dot"></span> SIMULATED SYSTEM <span class="catalog-id">${id}</span></div>
    <h1 id="body-title">${name}</h1><div class="body-type">${escape(system.stellarDescription)} · ${system.stellarClass}-class</div>
    <p class="body-description">An independent, deterministic illustrative planetary system generated for UNIVERSE X.</p>
    <div class="overview-stats"><div><strong>${system.planetCount}</strong><span>SIMULATED PLANETS</span></div><div><strong>${system.moonCount}</strong><span>SIMULATED MOONS</span></div></div>
    ${planetDetails}
    <div class="system-provenance">${icon('signal')}<p><strong>Fictional simulation data</strong><br>${escape(system.disclaimer)} Preview distances, sizes and periods use arbitrary system units.</p></div>
    <button class="primary-button" data-action="return-universe-map">${icon('galaxy')}<span>Return to Universe Map</span>${icon('arrow')}</button>`;
}
