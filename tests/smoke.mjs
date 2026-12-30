import { mockSolarPositions } from './solar-fixtures.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseURL = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:5173';
const outputDirectory = path.resolve(projectRoot, process.env.SMOKE_OUTPUT_DIR || 'work/smoke');
const playwright = process.env.PLAYWRIGHT_MODULE_PATH
  ? await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE_PATH, 'index.mjs')).href)
  : await import('playwright');

let server;
let browser;
const problems = [];

function observePage(page) {
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('response', response => {
    if (response.status() >= 400 && response.url().startsWith(baseURL)) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
}

async function reachable() {
  try {
    return (await fetch(baseURL, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

async function startServer() {
  if (await reachable()) return;
  const url = new URL(baseURL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`No server is responding at ${baseURL}`);
  }
  const vite = path.join(projectRoot, 'node_modules/vite/bin/vite.js');
  server = spawn(process.execPath, [vite, '--host', url.hostname, '--port', url.port || '5173', '--strictPort'], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', data => { output += data; });
  server.stderr.on('data', data => { output += data; });
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) throw new Error(`Vite failed to start:\n${output}`);
    if (await reachable()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out starting Vite:\n${output}`);
}

async function assertRenderedScene(page) {
  const sample = await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => {
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2');
      if (!gl || gl.isContextLost()) return resolve({ valid: false });
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let illuminated = 0;
      let minimum = 255;
      let maximum = 0;
      for (let index = 0; index < pixels.length; index += 16) {
        const luminance = Math.max(pixels[index], pixels[index + 1], pixels[index + 2]);
        minimum = Math.min(minimum, luminance);
        maximum = Math.max(maximum, luminance);
        if (luminance > 28) illuminated++;
      }
      resolve({ valid: true, width, height, illuminated, minimum, maximum });
    });
  }));
  assert.equal(sample.valid, true, 'The scene must have a live WebGL2 context');
  assert.ok(sample.width > 200 && sample.height > 200, 'The rendering surface must cover the viewport');
  assert.ok(sample.illuminated > 20, `The GPU must draw visible scene content: ${JSON.stringify(sample)}`);
  assert.ok(sample.maximum - sample.minimum > 30, `The scene must contain contrast, not a blank canvas: ${JSON.stringify(sample)}`);
  return sample;
}

try {
  await mkdir(outputDirectory, { recursive: true });
  await startServer();
  browser = await playwright.chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  observePage(page);
  page.setDefaultTimeout(15000);
  // The simulation loads large local texture maps progressively. DOM readiness
  // is the useful boundary here; the explicit canvas and render checks below
  // prove that the WebGL surface is actually alive.
  await mockSolarPositions(page);
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.locator('canvas').waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForTimeout(1000);
  const rendering = await assertRenderedScene(page);

  await page.waitForFunction(() => window.__COSMIC__?.app && document.body.dataset.mode === 'explore');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.selectedBody), null, 'The initial scene should open as an overview without a selected planet');
  assert.equal(await page.locator('.body-button.active').count(), 0, 'No planet should be marked active on first load');
  assert.match(await page.locator('#body-title').textContent(), /Our solar/i);
  await page.locator('[data-action="galaxy"]:visible').first().click();
  await page.waitForFunction(() => document.body.dataset.view === 'galaxy' && window.__COSMIC__.app.galaxy.group.visible);
  assert.match(await page.locator('#body-title').textContent(), /Milky\s*Way/);
  await page.locator('[data-action="explore"]:visible').first().click();
  await page.waitForFunction(() => document.body.dataset.view === 'solar' && window.__COSMIC__.app.universe.group.visible);

  await page.locator('[data-action="universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && window.__COSMIC__.app.universeMap.group.visible);
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);
  assert.deepEqual(await page.evaluate(() => ({ min: window.__COSMIC__.app.cameraRig.controls.minDistance, max: window.__COSMIC__.app.cameraRig.controls.maxDistance })), { min: 8, max: 2200 }, 'Universe Map must use its own zoom limits');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universe.group.visible), false, 'Universe Map must hide the Solar System group');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.galaxy.group.visible), false, 'Universe Map must hide the Milky Way group');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.scene.children.filter(group => group.name === 'UNIVERSE X Universe Map').length), 1, 'Repeated view changes must keep one map group');

  await page.setViewportSize({ width: 1100, height: 850 });
  await page.waitForTimeout(100);
  const projectVisibleMapStar = async excludedId => page.evaluate(excluded => {
    const app = window.__COSMIC__.app;
    const canvas = app.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    app.camera.updateMatrixWorld(true);
    for (const system of app.universeMap.systems.slice(1)) {
      if (system.id === excluded) continue;
      const point = new app.camera.position.constructor(...system.coordinates).project(app.camera);
      const x = rect.left + (point.x + 1) * 0.5 * rect.width;
      const y = rect.top + (-point.y + 1) * 0.5 * rect.height;
      if (point.z > -1 && point.z < 1 && x > rect.left + rect.width * 0.24 && x < rect.left + rect.width * 0.69 && y > rect.top + rect.height * 0.28 && y < rect.top + rect.height * 0.72) return { id: system.id, x, y, name: system.name };
    }
    return null;
  }, excludedId);
  const firstMouseStar = await projectVisibleMapStar(null);
  assert.ok(firstMouseStar, 'A generated star should be visible in the unobstructed map area at the resized viewport');
  await page.mouse.move(firstMouseStar.x, firstMouseStar.y);
  await page.waitForTimeout(100);
  const hoverProbe = await page.evaluate(({ x, y, target }) => {
    const app = window.__COSMIC__.app;
    const rect = app.renderer.domElement.getBoundingClientRect();
    app.pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    app.raycaster.setFromCamera(app.pointer, app.camera);
    app.configureMapPointTolerance(rect.height);
    const hits = app.raycaster.intersectObject(app.universeMap.points, false).slice(0, 3).map(hit => ({ id: app.universeMap.systems[hit.index]?.id, distanceToRay: hit.distanceToRay }));
    return { hovered: app.universeMap.systems[app.universeMap.hoveredIndex]?.id, target, hit: hits, element: document.elementFromPoint(x, y)?.tagName, elementClass: document.elementFromPoint(x, y)?.className, threshold: app.raycaster.params.Points.threshold };
  }, { ...firstMouseStar, target: firstMouseStar.id });
  assert.equal(hoverProbe.hovered, firstMouseStar.id, `Hover should resolve the projected star under the pointer: ${JSON.stringify(hoverProbe)}`);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universeMap.geometry.getAttribute('hovered').getX(window.__COSMIC__.app.universeMap.hoveredIndex)), 1, 'Hover must visibly highlight the raycast star point');
  await page.mouse.click(firstMouseStar.x, firstMouseStar.y);
  await page.waitForFunction(id => window.__COSMIC__.app.selectedStarSystem?.id === id && !window.__COSMIC__.app.cameraRig.transition, firstMouseStar.id);
  assert.equal(await page.locator('#map-star-name').textContent(), firstMouseStar.name, 'Mouse selection must display the clicked star name');
  assert.match(await page.locator('#map-star-id').textContent(), new RegExp(firstMouseStar.id));
  assert.match(await page.locator('#map-star-provenance').textContent(), /SIMULATED.*NOT A VERIFIED/);
  assert.ok(await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    return Math.hypot(...app.cameraRig.controls.target.toArray().map((value, index) => value - app.selectedStarSystem.coordinates[index])) < 0.01;
  }), 'Mouse selection must focus on the clicked star');
  await page.locator('[data-action="map-return-camera"]:visible').click();
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);

  await page.mouse.move(600, 420);
  await page.mouse.wheel(0, -180);
  await page.waitForTimeout(120);
  const secondMouseStar = await projectVisibleMapStar(firstMouseStar.id);
  assert.ok(secondMouseStar, 'A different generated star should be visible after zooming');
  await page.mouse.click(secondMouseStar.x, secondMouseStar.y);
  await page.waitForFunction(id => window.__COSMIC__.app.selectedStarSystem?.id === id && !window.__COSMIC__.app.cameraRig.transition, secondMouseStar.id);
  assert.notEqual(secondMouseStar.id, firstMouseStar.id, 'Different mouse clicks must resolve different generated records');
  assert.match(await page.locator('#map-star-id').textContent(), new RegExp(secondMouseStar.id));
  await page.locator('[data-action="map-return-camera"]:visible').click();
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);

  const emptyMapPoint = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    const rect = app.renderer.domElement.getBoundingClientRect();
    for (let row = 0; row < 6; row++) for (let column = 0; column < 8; column++) {
      const x = rect.left + rect.width * (0.25 + column * 0.055);
      const y = rect.top + rect.height * (0.25 + row * 0.085);
      app.pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
      app.raycaster.setFromCamera(app.pointer, app.camera);
      app.configureMapPointTolerance(rect.height);
      if (!app.universeMap.hover(app.raycaster)) return { x, y };
    }
    return null;
  });
  assert.ok(emptyMapPoint, 'The map should contain an empty-space cursor location');
  await page.mouse.click(emptyMapPoint.x, emptyMapPoint.y);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.selectedStarSystem?.id), secondMouseStar.id, 'Empty-space clicks must not select another star');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(100);

  const canvasBounds = await page.locator('canvas').boundingBox();
  const mapInputBefore = await page.evaluate(() => {
    const rig = window.__COSMIC__.app.cameraRig;
    return { position: rig.camera.position.toArray(), target: rig.controls.target.toArray(), distance: rig.camera.position.distanceTo(rig.controls.target) };
  });
  await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.48, canvasBounds.y + canvasBounds.height * 0.48);
  await page.mouse.down();
  await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.54, canvasBounds.y + canvasBounds.height * 0.43, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const mapAfterOrbit = await page.evaluate(() => window.__COSMIC__.app.camera.position.toArray());
  assert.ok(Math.hypot(...mapInputBefore.position.map((value, index) => value - mapAfterOrbit[index])) > 1, 'Dragging in Universe Map must orbit the camera');
  const mapTargetBeforePan = await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.target.toArray());
  await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.48, canvasBounds.y + canvasBounds.height * 0.48);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(canvasBounds.x + canvasBounds.width * 0.51, canvasBounds.y + canvasBounds.height * 0.51, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(120);
  const mapAfterPan = await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.target.toArray());
  assert.ok(Math.hypot(...mapTargetBeforePan.map((value, index) => value - mapAfterPan[index])) > 0.1, 'Right-dragging in Universe Map must pan the camera target');
  await page.mouse.wheel(0, -180);
  await page.waitForTimeout(120);
  const mapAfterZoom = await page.evaluate(() => window.__COSMIC__.app.camera.position.distanceTo(window.__COSMIC__.app.cameraRig.controls.target));
  assert.notEqual(mapAfterZoom, mapInputBefore.distance, 'Scrolling in Universe Map must zoom the camera');
  const mapCameraBeforeFocus = await page.evaluate(() => {
    const camera = window.__COSMIC__.app.cameraRig;
    return { position: camera.camera.position.toArray(), target: camera.controls.target.toArray() };
  });
  await page.evaluate(() => window.__COSMIC__.app.selectStarSystem(window.__COSMIC__.app.universeMap.systems[1]));
  await page.waitForFunction(() => window.__COSMIC__.app.selectedStarSystem?.isSimulated && !window.__COSMIC__.app.cameraRig.transition);
  assert.deepEqual(await page.evaluate(() => ({ min: window.__COSMIC__.app.cameraRig.controls.minDistance, max: window.__COSMIC__.app.cameraRig.controls.maxDistance })), { min: 5, max: 2200 }, 'Focusing a map star must retain map-specific zoom limits');
  assert.match(await page.locator('#map-star-provenance').textContent(), /SIMULATED.*NOT A VERIFIED/);
  const focusedTarget = await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.target.toArray());
  const selectedCoordinates = await page.evaluate(() => window.__COSMIC__.app.selectedStarSystem.coordinates);
  assert.ok(Math.hypot(...focusedTarget.map((value, index) => value - selectedCoordinates[index])) < 0.01, 'Focusing a selected star must move the camera target to its coordinates');
  await page.locator('[data-action="map-return-camera"]:visible').click();
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);
  const mapCameraRestored = await page.evaluate(() => {
    const camera = window.__COSMIC__.app.cameraRig;
    return { position: camera.camera.position.toArray(), target: camera.controls.target.toArray() };
  });
  assert.ok(Math.hypot(...mapCameraBeforeFocus.position.map((value, index) => value - mapCameraRestored.position[index])) < 0.1, 'Return to previous map view must restore the camera position');
  assert.ok(Math.hypot(...mapCameraBeforeFocus.target.map((value, index) => value - mapCameraRestored.target[index])) < 0.1, 'Return to previous map view must restore the camera target');

  const generatedEntry = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    app.selectStarSystem(app.universeMap.systems[1]);
    return { starId: app.selectedStarSystem.id };
  });
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);
  generatedEntry.camera = await page.evaluate(() => {
    const camera = window.__COSMIC__.app.cameraRig.captureState();
    return { position: camera.position.toArray(), target: camera.target.toArray() };
  });
  await page.locator('[data-action="explore-star-system"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'generated-system' && window.__COSMIC__.app.generatedSystemPreview);
  const generatedSystem = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    return { starId: app.generatedSystemPreview.data.id, planetCount: app.generatedSystemPreview.data.planetCount, groupCount: app.scene.children.filter(child => child.name === `Illustrative planetary system ${app.selectedStarSystem.id}`).length, solarVisible: app.universe.group.visible };
  });
  assert.equal(generatedSystem.starId, generatedEntry.starId);
  assert.ok(generatedSystem.planetCount >= 3);
  assert.equal(generatedSystem.groupCount, 1, 'Entering a generated system must add one preview group');
  assert.equal(generatedSystem.solarVisible, false, 'Generated preview must remain separate from the original Solar System');
  assert.match(await page.locator('#body-title').textContent(), /Simulated System/);
  assert.match(await page.locator('.system-provenance').textContent(), /Fictional simulation data/);
  await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    const planet = app.generatedSystemPreview.data.planets[0];
    app.selectPreviewPlanet(planet);
  });
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition && window.__COSMIC__.app.selectedPreviewPlanet);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.selectedPreviewPlanet.id), generatedSystem.starId + '-planet-01');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.maxDistance), 180, 'Planet focus must use planetary-system camera limits');
  await page.locator('[data-action="return-universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && !window.__COSMIC__.app.generatedSystemPreview && !window.__COSMIC__.app.cameraRig.transition);
  const mapAfterGeneratedReturn = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    const camera = app.cameraRig.captureState();
    return { camera: { position: camera.position.toArray(), target: camera.target.toArray() }, selectedId: app.selectedStarSystem.id, attachedPreview: app.scene.children.some(child => child.name.startsWith('Illustrative planetary system ')) };
  });
  assert.equal(mapAfterGeneratedReturn.selectedId, generatedEntry.starId, 'Returning must retain the selected map star');
  assert.equal(mapAfterGeneratedReturn.attachedPreview, false, 'Returning must remove the preview group');
  const restoredDistance = Math.hypot(...generatedEntry.camera.position.map((value, index) => value - mapAfterGeneratedReturn.camera.position[index]));
  assert.ok(restoredDistance < 0.1, `Returning must restore the selected-star camera position (delta ${restoredDistance})`);
  assert.ok(Math.hypot(...generatedEntry.camera.target.map((value, index) => value - mapAfterGeneratedReturn.camera.target[index])) < 0.1, 'Returning must restore the selected-star camera target');

  await page.waitForTimeout(100);
  const mapGeometryBaseline = await page.evaluate(() => window.__COSMIC__.app.renderer.info.memory.geometries);
  for (let cycle = 0; cycle < 2; cycle++) {
    await page.locator('[data-action="explore-star-system"]:visible').click();
    await page.waitForFunction(() => document.body.dataset.view === 'generated-system' && window.__COSMIC__.app.generatedSystemPreview);
    const repeat = await page.evaluate(() => {
      const app = window.__COSMIC__.app;
      window.__previousPreview = app.generatedSystemPreview;
      return app.generatedSystemPreview.data.planets;
    });
    assert.deepEqual(repeat, await page.evaluate(() => window.__COSMIC__.app.generatedSystemPreview.data.planets), 'Repeated entry for one star must recreate the same planets');
    await page.locator('[data-action="return-universe-map"]:visible').click();
    await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && !window.__COSMIC__.app.generatedSystemPreview);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__previousPreview.disposed), true, 'Leaving a generated system must dispose its previous preview');
    assert.equal(await page.evaluate(() => window.__COSMIC__.app.scene.children.filter(child => child.name.startsWith('Illustrative planetary system ')).length), 0, 'Repeated view changes must not leave preview groups attached');
    assert.equal(await page.evaluate(() => window.__COSMIC__.app.renderer.info.memory.geometries), mapGeometryBaseline, 'Repeated system transitions must return GPU geometry usage to the map baseline');
  }

  await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    app.selectStarSystem(app.universeMap.systems[0]);
  });
  await page.locator('[data-action="explore-star-system"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'solar' && window.__COSMIC__.app.universe.group.visible);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.generatedSystemPreview), null, 'Sol must use the original Solar System, without a generated preview');
  await page.locator('[data-action="universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && window.__COSMIC__.app.universeMap.group.visible);
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);

  const mapStateBeforeGalaxy = await page.evaluate(() => {
    const camera = window.__COSMIC__.app.cameraRig;
    return { position: camera.camera.position.toArray(), target: camera.controls.target.toArray() };
  });
  await page.locator('.mode-switch [data-action="galaxy"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'galaxy' && window.__COSMIC__.app.galaxy.group.visible && !window.__COSMIC__.app.universeMap.group.visible);
  await page.locator('[data-galaxy-view="sky"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.cameraRig.skyMode === true);
  await page.locator('[data-action="universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && window.__COSMIC__.app.universeMap.group.visible);
  await page.waitForFunction(() => !window.__COSMIC__.app.cameraRig.transition);
  const mapStateRestored = await page.evaluate(() => {
    const camera = window.__COSMIC__.app.cameraRig;
    return { position: camera.camera.position.toArray(), target: camera.controls.target.toArray() };
  });
  assert.ok(Math.hypot(...mapStateBeforeGalaxy.position.map((value, index) => value - mapStateRestored.position[index])) < 0.1, 'Re-entering Universe Map must restore its previous camera position');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universeMap.group.visible), true);
  const galaxyJourneyStar = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    const rect = app.renderer.domElement.getBoundingClientRect();
    app.camera.updateMatrixWorld(true);
    for (const system of app.universeMap.systems.slice(1)) {
      const point = new app.camera.position.constructor(...system.coordinates).project(app.camera);
      const x = rect.left + (point.x + 1) * .5 * rect.width;
      const y = rect.top + (-point.y + 1) * .5 * rect.height;
      if (point.z > -1 && point.z < 1 && x > rect.left + rect.width * .46 && x < rect.left + rect.width * .66 && y > rect.top + rect.height * .43 && y < rect.top + rect.height * .68) return { id: system.id, x, y };
    }
    return null;
  });
  assert.ok(galaxyJourneyStar, 'The Galaxy return path should expose a clickable simulated star');
  await page.mouse.click(galaxyJourneyStar.x, galaxyJourneyStar.y);
  await page.waitForFunction(id => window.__COSMIC__.app.selectedStarSystem?.id === id && !window.__COSMIC__.app.cameraRig.transition, galaxyJourneyStar.id);
  await page.locator('[data-action="explore-star-system"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'generated-system' && window.__COSMIC__.app.generatedSystemPreview);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.generatedSystemPreview.data.id), galaxyJourneyStar.id, 'Galaxy-to-system navigation must retain the clicked star');
  await page.locator('[data-action="return-universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map' && !window.__COSMIC__.app.generatedSystemPreview && !window.__COSMIC__.app.cameraRig.transition);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.selectedStarSystem.id), galaxyJourneyStar.id, 'Returning from the planetary system must restore the map selection');
  await page.locator('.mode-switch [data-action="galaxy"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'galaxy');
  await page.waitForFunction(() => window.__COSMIC__.app.cameraRig.skyMode === true);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.galaxy.group.visible), true, 'The Galaxy sky panorama must remain available after map navigation');
  await page.locator('[data-action="explore"]:visible').first().click();
  await page.waitForFunction(() => document.body.dataset.view === 'solar' && window.__COSMIC__.app.universe.group.visible);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universeMap.group.visible), false, 'Returning to Explore must hide the map group');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.maxDistance), 1000, 'Returning to Solar System must restore its existing maximum camera distance');

  const initialListenerCount = await page.evaluate(() => window.__COSMIC__.app.bound.length);
  for (let cycle = 0; cycle < 2; cycle++) {
    await page.locator('[data-action="universe-map"]:visible').click();
    await page.waitForFunction(() => document.body.dataset.view === 'universe-map');
    await page.locator('[data-action="explore"]:visible').first().click();
    await page.waitForFunction(() => document.body.dataset.view === 'solar');
  }
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.scene.children.filter(group => group.name === 'UNIVERSE X Universe Map').length), 1, 'Repeated entry and exit must not duplicate map groups');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.bound.length), initialListenerCount, 'View changes must not register additional application listeners');

  await page.locator('[data-action="lock-orbit"]:visible').click();
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.enabled), false, 'Lock orbit must disable orbital camera input');
  await page.locator('[data-action="lock-orbit"]:visible').click();
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.cameraRig.controls.enabled), true, 'Unlock orbit must restore orbital camera input');
  const initialDays = await page.evaluate(() => window.__COSMIC__.app.clock.days);
  await page.locator('[data-action="pause"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.clock.paused);
  const pausedDays = await page.evaluate(() => window.__COSMIC__.app.clock.days);
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.clock.days), pausedDays, 'Pause must stop simulation time');
  await page.locator('#time-speed').selectOption('10');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.clock.speed), 10);
  await page.locator('[data-action="pause"]:visible').click();
  await page.waitForFunction(previousDays => window.__COSMIC__.app.clock.days > previousDays, pausedDays);
  assert.ok(pausedDays >= initialDays);

  await page.locator('[data-body="saturn"]').first().click();
  await page.waitForFunction(() => document.querySelector('#body-title')?.textContent.includes('Saturn'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outputDirectory, 'saturn.png') });

  await page.locator('[data-action="flight"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'flight');
  await page.locator('#flight-speed').waitFor({ state: 'visible' });
  await page.keyboard.down('w');
  await page.waitForTimeout(800);
  await page.keyboard.up('w');
  await page.waitForFunction(() => parseFloat(document.querySelector('#flight-speed').textContent.replace(/,/g, '')) > 0);
  await page.screenshot({ path: path.join(outputDirectory, 'flight.png') });
  await page.locator('[data-action="brake"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.flight.velocity.length() < 0.001);
  await page.locator('[data-action="view"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.flight.view === 'cockpit');
  await page.screenshot({ path: path.join(outputDirectory, 'cockpit.png') });
  await page.locator('[data-action="view"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.flight.view === 'chase');
  await page.locator('[data-action="autopilot"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.flight._telemetry.autopilot);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.body.dataset.mode), 'flight');
  await page.screenshot({ path: path.join(outputDirectory, 'autopilot.png') });
  await page.keyboard.press('a');
  await page.waitForFunction(() => !window.__COSMIC__.app.flight._telemetry.autopilot);
  await page.locator('[data-action="reset-flight"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.flight.velocity.length() < 0.001);
  await page.locator('[data-action="explore"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'explore');

  // Inner-planet regression: assisted journeys must settle outside Earth and
  // Mars instead of launching into an uncontrolled orbit.
  for (const destination of ['earth', 'mars']) {
    await page.locator(`[data-body="${destination}"]`).first().click();
    await page.locator('[data-action="autopilot"]:visible').click();
    await page.waitForFunction(() => window.__COSMIC__.app.flight._telemetry.arrived, { timeout: 15000 });
    const approach = await page.evaluate(() => { const app = window.__COSMIC__.app; return { distance: app.flight._telemetry.distance, speed: app.flight._telemetry.speed, target: app.flight._telemetry.targetName }; });
    assert.ok(approach.distance > 0 && approach.speed < 0.1 && approach.target.toLowerCase() === destination, `${destination} autopilot should settle safely: ${JSON.stringify(approach)}`);
    await page.locator('[data-action="explore"]:visible').click();
    await page.waitForFunction(() => document.body.dataset.mode === 'explore');
  }

  await page.locator('[data-action="help"]:visible').click();
  await page.locator('#modal').waitFor({ state: 'visible' });
  await page.locator('[data-action="close-modal"]:visible').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await page.locator('[data-action="overview"]:visible').click();
  await page.waitForFunction(() => window.__COSMIC__.app.selectedBody === null);
  await page.locator('[data-action="universe-map"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.view === 'universe-map');
  await page.locator('[data-action="flight"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'flight' && document.body.dataset.view === 'solar');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universeMap.group.visible), false, 'Entering flight from Universe Map must exit to the existing Solar System view first');
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.universe.group.visible), true);
  assert.equal(await page.evaluate(() => window.__COSMIC__.app.selectedBody), null, 'Free flight should not silently target Earth');
  assert.match(await page.locator('#body-title').textContent(), /Free flight/i);
  assert.match(await page.locator('.scene-location').textContent(), /Free flight/i);
  await page.locator('[data-action="explore"]:visible').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'explore');

  await page.screenshot({ path: path.join(outputDirectory, 'desktop.png') });
  const cleanup = await page.evaluate(() => {
    const app = window.__COSMIC__.app;
    const map = app.universeMap;
    app.dispose();
    return { running: app.running, mapDisposed: map.disposed, mapAttached: app.scene.children.includes(map.group), appExposed: Boolean(window.__COSMIC__?.app) };
  });
  assert.deepEqual(cleanup, { running: false, mapDisposed: true, mapAttached: false, appExposed: false }, 'App disposal must stop the loop and remove the map group');
  // Release the first WebGL context before exercising the mobile viewport.
  // SwiftShader-backed Chrome can otherwise evict the second context on
  // machines with a low active-context budget.
  await page.close();
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  observePage(mobile);
  mobile.setDefaultTimeout(15000);
  mobile.setDefaultNavigationTimeout(60000);
  await mockSolarPositions(mobile);
  await mobile.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await mobile.waitForFunction(() => window.__COSMIC__?.app);
  await mobile.waitForTimeout(1000);
  const layout = await mobile.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  assert.ok(layout.scrollWidth <= layout.width + 1, `Mobile layout must not overflow horizontally: ${JSON.stringify(layout)}`);
  await mobile.locator('#rotate-device').waitFor({ state: 'visible' });
  assert.match(await mobile.locator('#rotate-device').innerText(), /Rotate your device/i);
  await mobile.screenshot({ path: path.join(outputDirectory, 'mobile.png') });
  await mobile.setViewportSize({ width: 844, height: 390 });
  await mobile.locator('canvas').waitFor({ state: 'visible' });
  await assertRenderedScene(mobile);
  await mobile.waitForTimeout(300);
  assert.equal(await mobile.locator('#rotate-device').evaluate((element) => getComputedStyle(element).display), 'none', 'Rotate prompt should hide in landscape');
  await mobile.locator('[data-action="flight"]:visible').click();
  await mobile.waitForFunction(() => document.body.dataset.mode === 'flight');
  await mobile.locator('#flight-speed').waitFor({ state: 'visible' });
  const steer = mobile.locator('[data-touch-steer]');
  await steer.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 70, clientY: 180, bubbles: true });
  await mobile.locator('#virtual-joystick.active').waitFor({ state: 'visible' });
  await steer.dispatchEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 110, clientY: 160, bubbles: true });
  await mobile.waitForFunction(() => window.__COSMIC__.app.flight.touchSteering.x > .5);
  const thrustZone = mobile.locator('[data-touch-thrust]');
  await thrustZone.dispatchEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 760, clientY: 180, bubbles: true });
  await mobile.waitForFunction(() => window.__COSMIC__.app.flight.touchThrottle > 0);
  assert.equal(await mobile.evaluate(() => window.__COSMIC__.app.flight.inputs.has('boost')), false, 'Using both thumbs must not silently boost');
  await thrustZone.dispatchEvent('pointerup', { pointerId: 2, pointerType: 'touch', clientX: 760, clientY: 180, bubbles: true });
  await steer.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'touch', bubbles: true });
  await mobile.waitForFunction(() => window.__COSMIC__.app.flight.touchSteering.length() === 0 && window.__COSMIC__.app.flight.touchThrottle === 0);
  await mobile.locator('#virtual-joystick.active').waitFor({ state: 'hidden' });
  await mobile.screenshot({ path: path.join(outputDirectory, 'mobile-flight.png') });
  await mobile.locator('[data-action="explore"]:visible').click();
  await mobile.waitForFunction(() => document.body.dataset.mode === 'explore');
  assert.deepEqual(problems, [], 'The app must load and run without browser or resource errors');
  console.log(JSON.stringify({ status: 'passed', baseURL, rendering, screenshots: outputDirectory }, null, 2));
} catch (error) {
  if (browser) {
    let index = 0;
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        await page.screenshot({ path: path.join(outputDirectory, `failure-${index++}.png`) }).catch(() => {});
      }
    }
  }
  throw error;
} finally {
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
}
