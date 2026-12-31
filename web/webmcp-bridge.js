'use strict';

/**
 * Device and simulator tools for AI agents. The same tools are registered with the browser's WebMCP API when
 * it exists and exposed as window.__iosCanvasMCP for page automation. app.js supplies the live fleet through
 * window.IosCanvasWebMCP.register(fleetApi).
 */
(function (root) {

const SENSOR_DEFAULTS = {
  accelerometer: { x: 0, y: 0, z: -1 }, shakeCount: 0, location: { lat: 37.7749, lon: -122.4194, city: 'San Francisco' },
  battery: { level: 1, charging: false }, network: { mode: 'wifi' }, compass: { heading: 0, cardinal: 'N' },
  lastPhoto: null, lastHaptic: null, lastBiometrics: null, lastPush: null, lastDeepLink: null,
};
const NETWORK_MODES = ['wifi', '5g', 'offline'];
const CAMERA_PRESETS = ['studio', 'yosemite', 'receipt'];
const HAPTIC_STYLES = ['light', 'medium', 'heavy', 'success'];
const BIOMETRIC_RESULTS = ['pass', 'fail'];
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const CAMERA_META = {
  studio: { label: 'Studio Portrait', resolution: '4032×3024', iso: 100, shutter: '1/125s' },
  yosemite: { label: 'Yosemite Valley', resolution: '4032×3024', iso: 64, shutter: '1/500s' },
  receipt: { label: 'Receipt Scan', resolution: '3024×4032', iso: 200, shutter: '1/60s' },
};
const BANNER_TIME = 5000;

const sensorsByInstance = new Map();
const banners = new WeakMap();
const cameraOverlays = new WeakMap();
const compassOverlays = new WeakMap();
const faceIdOverlays = new WeakMap();
let fleet = null;

/* ---------- Fleet ---------- */

function requireFleet() {
  if (!fleet) throw new Error('The simulator fleet isn’t ready yet. Wait for the page to finish loading.');
  return fleet;
}

/** Fleet methods report failure as {ok: false, error}. Agents need it as an error. */
function check(result, fallback) {
  if (result === false || result?.ok === false) throw new Error(result.error ?? fallback);
  return result;
}

async function findInstance(instanceId) {
  const list = await requireFleet().list();
  if (!list.length) throw new Error('No simulators are running. Start one with sim.spawn.');
  if (!instanceId) return list.find((entry) => entry.active) ?? list[0];
  const match = list.find((entry) => entry.instanceId === instanceId);
  if (!match) throw new Error(`No simulator “${instanceId}”. Running: ${list.map((entry) => entry.instanceId).join(', ')}.`);
  return match;
}

const isReactNative = (instanceId) => Boolean(root.IosCanvasRN?.has(instanceId));

/* ---------- Sensors ---------- */

/** A phone's first reading comes from the phone itself. The fleet UI counts a shake before reporting it, so its counters are skipped. */
function initialSensors(instanceId) {
  if (isReactNative(instanceId)) return root.IosCanvasRN.getSensors(instanceId);
  const { accelerometer, location, battery, network, compass } = { ...SENSOR_DEFAULTS, ...fleet?.getSensors?.(instanceId) };
  return { ...SENSOR_DEFAULTS, accelerometer, location, battery, network, compass };
}

const getSensors = (instanceId) => structuredClone(sensorsByInstance.get(instanceId) ?? initialSensors(instanceId));

const number = (value, name) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`“${name}” must be a number.`);
  return parsed;
};
const optional = (value, previous, name) => (value === undefined ? previous : number(value, name));
const headingToCardinal = (deg) => CARDINALS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

const SENSOR_EVENTS = {
  accelerometer: ({ accelerometer }, event) => ({
    accelerometer: Object.fromEntries(['x', 'y', 'z'].map((axis) => [axis, optional(event[axis], accelerometer[axis], axis)])),
  }),
  shake: ({ shakeCount }) => ({ shakeCount: shakeCount + 1 }),
  location: ({ location }, event) => {
    const lat = optional(event.lat, location.lat, 'lat');
    const lon = optional(event.lon, location.lon, 'lon');
    const moved = lat !== location.lat || lon !== location.lon;
    return { location: { lat, lon, city: event.city ?? (moved ? `${lat.toFixed(4)}, ${lon.toFixed(4)}` : location.city) } };
  },
  battery: ({ battery }, event) => ({
    battery: { level: Math.min(1, Math.max(0, optional(event.level, battery.level, 'level'))), charging: event.charging === undefined ? battery.charging : Boolean(event.charging) },
  }),
  network: (sensors, { mode }) => {
    if (!NETWORK_MODES.includes(mode)) throw new Error(`“mode” must be one of ${NETWORK_MODES.join(', ')}.`);
    return { network: { mode } };
  },
  compass: (sensors, { heading }) => {
    const raw = number(heading, 'heading');
    const normalized = Math.round(((raw % 360) + 360) % 360) % 360;
    return { compass: { heading: normalized, cardinal: headingToCardinal(normalized) } };
  },
  camera: (sensors, { preset = 'studio' }) => {
    if (!CAMERA_PRESETS.includes(preset)) throw new Error(`“preset” must be one of ${CAMERA_PRESETS.join(', ')}.`);
    return { lastPhoto: { preset, ...CAMERA_META[preset], at: Date.now() } };
  },
  haptics: (sensors, { style = 'medium' }) => {
    if (!HAPTIC_STYLES.includes(style)) throw new Error(`“style” must be one of ${HAPTIC_STYLES.join(', ')}.`);
    return { lastHaptic: { style, at: Date.now() } };
  },
  biometrics: (sensors, { result = 'pass' }) => {
    if (!BIOMETRIC_RESULTS.includes(result)) throw new Error(`“result” must be one of ${BIOMETRIC_RESULTS.join(', ')}.`);
    return { lastBiometrics: { result, authenticated: result === 'pass', at: Date.now() } };
  },
  push: (sensors, { title, body }) => ({ lastPush: { title: String(title ?? ''), body: String(body ?? ''), at: Date.now() } }),
  deep_link: (sensors, { url }) => ({ lastDeepLink: { url: String(url), at: Date.now() } }),
};

/** Updates one device's sensors and tells the app running on it, the fleet UI and any page listener. */
function emitSensor(instanceId, event) {
  const change = SENSOR_EVENTS[event?.type];
  if (!change) throw new Error(`Unknown sensor event “${event?.type}”. Use one of ${Object.keys(SENSOR_EVENTS).join(', ')}.`);
  const previous = getSensors(instanceId);
  const sensors = { ...previous, ...change(previous, event) };
  sensorsByInstance.set(instanceId, sensors);
  if (isReactNative(instanceId)) root.IosCanvasRN.updateSensors(instanceId, structuredClone(sensors));
  fleet?.onSensors?.(instanceId, structuredClone(sensors), event);
  root.dispatchEvent?.(new CustomEvent('ioscanvas:sensor', { detail: { instanceId, event, sensors: structuredClone(sensors) } }));
  return structuredClone(sensors);
}

const sensorTool = (type) => async ({ instanceId, ...event }) => {
  const target = await findInstance(instanceId);
  return { instanceId: target.instanceId, sensors: emitSensor(target.instanceId, { ...event, type }) };
};

/* ---------- Notification banner ---------- */

const BANNER_CSS = `
:host{position:absolute;z-index:3000;top:12px;left:10px;right:10px;display:block;font:15px/1.3 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:12px 14px;border-radius:24px;background:rgb(245 245 247/.86);backdrop-filter:blur(30px) saturate(1.8);color:#000;box-shadow:0 8px 28px rgb(0 0 0/.18);cursor:pointer;animation:in .45s cubic-bezier(.2,.9,.3,1)}
:host([data-dark]) button{background:rgb(44 44 46/.86);color:#fff}
:host([data-leaving]) button{transform:translateY(-140%);opacity:0;transition:transform .3s ease-in,opacity .3s}
button:focus-visible{outline:2px solid #4d7cff;outline-offset:2px}
.icon{flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:9px;background:#0a84ff;color:#fff;font-size:19px;font-weight:600}
.copy{flex:1;min-width:0}
b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.body{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden;overflow-wrap:anywhere}
@keyframes in{from{transform:translateY(-140%)}}
@media (prefers-reduced-motion:reduce){button{animation:none}:host([data-leaving]) button{transition:none}}`;

function showBanner(screen, appName, { title, body }) {
  banners.get(screen)?.();
  const { document } = root;
  const create = (tag, className, textContent = '') => Object.assign(document.createElement(tag), { className, textContent });
  const banner = document.createElement('div');
  banner.dataset.pushNotification = '';
  banner.setAttribute('role', 'status');
  banner.toggleAttribute('data-dark', screen.dataset.appearance === 'dark');
  const button = document.createElement('button');
  button.type = 'button';
  const copy = create('span', 'copy');
  copy.append(create('b', '', title), create('span', 'body', body));
  button.append(create('span', 'icon', (appName || 'A').charAt(0).toUpperCase()), copy);
  banner.attachShadow({ mode: 'open' }).append(create('style', '', BANNER_CSS), button);

  const remove = () => { clearTimeout(timer); banner.remove(); if (banners.get(screen) === remove) banners.delete(screen); };
  const leave = () => { banner.toggleAttribute('data-leaving', true); clearTimeout(timer); timer = setTimeout(remove, 300); };
  let timer = setTimeout(leave, BANNER_TIME);
  banner.addEventListener('click', (event) => { event.stopPropagation(); leave(); });
  banners.set(screen, remove);
  screen.append(banner);
}

async function pushNotification({ instanceId, title, body }) {
  const target = await findInstance(instanceId);
  const sensors = emitSensor(target.instanceId, { type: 'push', title, body });
  const screen = await fleet.getScreen(target.instanceId);
  if (!screen) throw new Error(`“${target.instanceId}” received the notification, but its screen isn’t on the page to show it.`);
  showBanner(screen, target.project, sensors.lastPush);
  return { instanceId: target.instanceId, notification: sensors.lastPush };
}

/* ---------- Hardware Overlays (Camera, Compass, Face ID) ---------- */

const CAMERA_CSS = `
:host{position:absolute;inset:0;z-index:3010;pointer-events:none;font:13px/1.3 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
.flash{position:absolute;inset:0;background:#fff;opacity:0;animation:shutter .28s ease-out}
.toast{position:absolute;left:14px;right:14px;bottom:28px;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:18px;background:rgb(22 22 26/.9);backdrop-filter:blur(24px) saturate(1.8);color:#fff;box-shadow:0 12px 32px rgb(0 0 0/.38),inset 0 0 0 .5px rgb(255 255 255/.14);pointer-events:auto;cursor:pointer;animation:toast-in .32s cubic-bezier(.22,1,.36,1)}
:host([data-leaving]) .toast{transform:translateY(22px) scale(.96);opacity:0;transition:transform .22s ease-in,opacity .22s}
.thumb{position:relative;width:44px;height:44px;flex:none;border-radius:10px;overflow:hidden;border:1px solid rgb(255 255 255/.18)}
.thumb.studio{background:radial-gradient(circle at 30% 28%,#ffd7a3,#7d6bff 52%,#1c1c2e)}
.thumb.yosemite{background:linear-gradient(180deg,#5ba4ff 0%,#a9d4ff 48%,#4a5d6e 48%,#2b3a30 100%)}
.thumb.receipt{background:linear-gradient(180deg,#f7f7f2,#e6e6de);box-shadow:inset 0 0 0 4px #222}
.thumb.receipt::after{content:"";position:absolute;inset:10px 9px;background:repeating-linear-gradient(180deg,#666 0 2px,transparent 2px 6px);opacity:.65}
.copy{flex:1;min-width:0}
.title{display:block;font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta{display:block;font-size:11.5px;color:rgb(255 255 255/.68);font-variant-numeric:tabular-nums}
.ring{width:22px;height:22px;flex:none;border-radius:50%;border:2px solid #fff;box-shadow:inset 0 0 0 2px #000;background:#fff}
@keyframes shutter{0%{opacity:.95}100%{opacity:0}}
@keyframes toast-in{from{transform:translateY(24px) scale(.94);opacity:0}}
@media (prefers-reduced-motion:reduce){.flash,.toast{animation:none}:host([data-leaving]) .toast{transition:none}}`;

function showCameraOverlay(screen, photo) {
  cameraOverlays.get(screen)?.();
  const { document } = root;
  const host = document.createElement('div');
  host.dataset.cameraCapture = photo.preset;
  host.setAttribute('role', 'status');
  const style = Object.assign(document.createElement('style'), { textContent: CAMERA_CSS });
  const flash = Object.assign(document.createElement('div'), { className: 'flash' });
  const toast = Object.assign(document.createElement('div'), { className: 'toast' });
  const thumb = Object.assign(document.createElement('div'), { className: `thumb ${photo.preset}` });
  const copy = Object.assign(document.createElement('div'), { className: 'copy' });
  const title = Object.assign(document.createElement('span'), { className: 'title', textContent: `Captured · ${photo.label}` });
  const meta = Object.assign(document.createElement('span'), { className: 'meta', textContent: `${photo.resolution} · ISO ${photo.iso} · ${photo.shutter}` });
  const ring = Object.assign(document.createElement('div'), { className: 'ring' });
  copy.append(title, meta);
  toast.append(thumb, copy, ring);
  host.attachShadow({ mode: 'open' }).append(style, flash, toast);

  const remove = () => { clearTimeout(timer); host.remove(); if (cameraOverlays.get(screen) === remove) cameraOverlays.delete(screen); };
  const leave = () => { host.toggleAttribute('data-leaving', true); clearTimeout(timer); timer = setTimeout(remove, 240); };
  let timer = setTimeout(leave, 2800);
  toast.addEventListener('click', (event) => { event.stopPropagation(); leave(); });
  cameraOverlays.set(screen, remove);
  screen.append(host);
}

const COMPASS_CSS = `
:host{position:absolute;z-index:3005;top:64px;right:14px;pointer-events:none;font:12px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
.pill{display:flex;align-items:center;gap:7px;padding:6px 10px;border-radius:999px;background:rgb(20 20 24/.86);backdrop-filter:blur(20px) saturate(1.8);color:#fff;box-shadow:0 8px 22px rgb(0 0 0/.3),inset 0 0 0 .5px rgb(255 255 255/.14);font-variant-numeric:tabular-nums;transition:opacity .25s ease,transform .25s ease}
:host([data-leaving]) .pill{opacity:0;transform:translateY(-4px)}
.dial{width:16px;height:16px;border-radius:50%;border:1px solid rgb(255 255 255/.3);display:grid;place-items:center}
.needle{width:2px;height:10px;border-radius:1px;background:linear-gradient(180deg,#ff453a 50%,#fff 50%);transition:transform .12s linear}
b{font-weight:600}
@media (prefers-reduced-motion:reduce){.pill,.needle{transition:none}}`;

function showCompassOverlay(screen, compass) {
  let active = compassOverlays.get(screen);
  if (!active) {
    const { document } = root;
    const host = document.createElement('div');
    host.dataset.compassOverlay = '';
    const style = Object.assign(document.createElement('style'), { textContent: COMPASS_CSS });
    const pill = Object.assign(document.createElement('div'), { className: 'pill' });
    const dial = Object.assign(document.createElement('span'), { className: 'dial' });
    const needle = Object.assign(document.createElement('span'), { className: 'needle' });
    const label = document.createElement('b');
    dial.append(needle);
    pill.append(dial, label);
    host.attachShadow({ mode: 'open' }).append(style, pill);
    screen.append(host);
    active = {
      host, needle, label, timer: null,
      remove() { clearTimeout(active.timer); host.remove(); if (compassOverlays.get(screen) === active) compassOverlays.delete(screen); },
    };
    compassOverlays.set(screen, active);
  }
  active.host.toggleAttribute('data-leaving', false);
  active.needle.style.transform = `rotate(${compass.heading}deg)`;
  active.label.textContent = `${compass.heading}° ${compass.cardinal}`;
  clearTimeout(active.timer);
  active.timer = setTimeout(() => {
    active.host.toggleAttribute('data-leaving', true);
    active.timer = setTimeout(() => active.remove(), 260);
  }, 1800);
}

const FACE_ID_CSS = `
:host{position:absolute;z-index:3020;top:14px;left:50%;transform:translateX(-50%);pointer-events:none;font:13px/1.2 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
.island-card{display:flex;align-items:center;gap:10px;min-width:244px;height:52px;padding:0 16px;border-radius:26px;background:#000;color:#fff;box-shadow:0 14px 36px rgb(0 0 0/.48),inset 0 0 0 .5px rgb(255 255 255/.14);pointer-events:auto;cursor:pointer;transform-origin:top center;animation:expand .34s cubic-bezier(.22,1.15,.36,1)}
.island-card.fail{animation:expand .34s cubic-bezier(.22,1.15,.36,1),reject .36s .22s ease-in-out}
:host([data-leaving]) .island-card{transform:scale(.56, .68);opacity:0;transition:transform .24s cubic-bezier(.4,0,1,1),opacity .2s}
.glyph{width:28px;height:28px;flex:none;border-radius:50%;display:grid;place-items:center}
.pass .glyph{background:rgb(48 209 88/.18);color:#30d158}
.fail .glyph{background:rgb(255 69 58/.18);color:#ff453a}
svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.label{font-weight:600;white-space:nowrap;letter-spacing:-.01em}
.pass .label{color:#eaffef}
.fail .label{color:#ffdad7}
@keyframes expand{from{transform:scale(.52, .68);opacity:.6}}
@keyframes reject{0%,100%{translate:0 0}25%,75%{translate:-6px 0}50%{translate:6px 0}}
@media (prefers-reduced-motion:reduce){.island-card,.island-card.fail{animation:none}:host([data-leaving]) .island-card{transition:none}}`;

function showFaceIdOverlay(screen, result) {
  faceIdOverlays.get(screen)?.();
  const { document } = root;
  const passed = result === 'pass';
  const host = document.createElement('div');
  host.dataset.faceId = result;
  host.setAttribute('role', 'status');
  const style = Object.assign(document.createElement('style'), { textContent: FACE_ID_CSS });
  const card = Object.assign(document.createElement('div'), { className: `island-card ${passed ? 'pass' : 'fail'}` });
  const glyph = Object.assign(document.createElement('span'), { className: 'glyph' });
  glyph.innerHTML = passed
    ? '<svg viewBox="0 0 20 20"><path d="M4.5 10.5 8.2 14.2 15.8 6.5"/></svg>'
    : '<svg viewBox="0 0 20 20"><path d="M6 6 14 14M14 6 6 14"/></svg>';
  const label = Object.assign(document.createElement('span'), {
    className: 'label',
    textContent: passed ? 'Face ID · Authenticated' : 'Face ID · Not Recognized',
  });
  card.append(glyph, label);
  host.attachShadow({ mode: 'open' }).append(style, card);

  const remove = () => { clearTimeout(timer); host.remove(); if (faceIdOverlays.get(screen) === remove) faceIdOverlays.delete(screen); };
  const leave = () => { host.toggleAttribute('data-leaving', true); clearTimeout(timer); timer = setTimeout(remove, 250); };
  let timer = setTimeout(leave, 2400);
  card.addEventListener('click', (event) => { event.stopPropagation(); leave(); });
  faceIdOverlays.set(screen, remove);
  screen.append(host);
}

async function captureCamera({ instanceId, preset = 'studio' }) {
  const target = await findInstance(instanceId);
  const sensors = emitSensor(target.instanceId, { type: 'camera', preset });
  const screen = await fleet.getScreen(target.instanceId);
  if (screen) showCameraOverlay(screen, sensors.lastPhoto);
  return { instanceId: target.instanceId, photo: sensors.lastPhoto, sensors };
}

async function setCompass({ instanceId, heading }) {
  const target = await findInstance(instanceId);
  const sensors = emitSensor(target.instanceId, { type: 'compass', heading });
  const screen = await fleet.getScreen(target.instanceId);
  if (screen) showCompassOverlay(screen, sensors.compass);
  return { instanceId: target.instanceId, compass: sensors.compass, sensors };
}

async function triggerHaptics({ instanceId, style = 'medium' }) {
  const target = await findInstance(instanceId);
  const sensors = emitSensor(target.instanceId, { type: 'haptics', style });
  return { instanceId: target.instanceId, haptic: sensors.lastHaptic, sensors };
}

async function triggerBiometrics({ instanceId, result = 'pass' }) {
  const target = await findInstance(instanceId);
  const sensors = emitSensor(target.instanceId, { type: 'biometrics', result });
  const screen = await fleet.getScreen(target.instanceId);
  if (screen) showFaceIdOverlay(screen, result);
  return { instanceId: target.instanceId, biometrics: sensors.lastBiometrics, sensors };
}

/* ---------- Tap and hierarchy ---------- */

const visibleText = (node) => (node.getAttribute('aria-label') ?? node.textContent ?? '').trim();

function findControl(scope, { actionId, nodeId, text }) {
  const controls = [...scope.querySelectorAll('[data-action]')].filter((node) => !node.matches(':disabled, [aria-disabled=true]'));
  if (actionId) return controls.find((node) => node.dataset.action === actionId);
  if (text) {
    const wanted = text.trim().toLowerCase();
    return controls.find((node) => visibleText(node).toLowerCase() === wanted) ?? controls.find((node) => visibleText(node).toLowerCase().includes(wanted));
  }
  const node = scope.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`);
  if (!node) throw new Error(`No view with nodeId “${nodeId}” is on screen. Read device.hierarchy for current ids.`);
  const control = node.closest('[data-action]') ?? node.querySelector('[data-action]');
  return controls.includes(control) ? control : undefined;
}

function payloadOf(scope, control) {
  if (control.type === 'checkbox') return String(!control.checked);
  if (control.matches('input, textarea')) return control.value;
  const from = control.dataset.payloadFrom && scope.querySelector(`[data-node-id="${CSS.escape(control.dataset.payloadFrom)}"]`);
  const field = from && (from.matches('input, textarea, select') ? from : from.querySelector('input, textarea, select'));
  return field ? field.value : control.dataset.payload;
}

async function tap({ instanceId, actionId, nodeId, text, payload }) {
  if (!actionId && !nodeId && !text) throw new Error('Pass an actionId, nodeId or text to tap.');
  const { instanceId: id } = await findInstance(instanceId);
  const scope = await fleet.getRoot(id);
  const control = scope && findControl(scope, { actionId, nodeId, text });
  if (!control && !(actionId && isReactNative(id))) throw new Error(`Nothing on screen responds to ${actionId ? `action “${actionId}”` : nodeId ? `nodeId “${nodeId}”` : `text “${text}”`}.`);
  const action = control?.dataset.action ?? actionId;
  const value = payload ?? (control ? payloadOf(scope, control) : undefined);
  if (isReactNative(id)) root.IosCanvasRN.dispatchAction(id, action, value);
  else check(await fleet.dispatchAction(id, action, value), 'The app didn’t accept that action.');
  return { instanceId: id, actionId: action, ...(value !== undefined && { payload: value }) };
}

async function hierarchy({ instanceId }) {
  const { instanceId: id, project, kind } = await findInstance(instanceId);
  const tree = isReactNative(id) ? root.IosCanvasRN.getResult(id).hierarchy : await fleet.getHierarchy(id);
  return { instanceId: id, project, kind, hierarchy: structuredClone(tree ?? []) };
}

/* ---------- Tools ---------- */

const INSTANCE = { instanceId: { type: 'string', description: 'Simulator to use, from sim.list. Defaults to the active one.' } };
const text = (description) => ({ type: 'string', description });
const range = (description, minimum, maximum) => ({ type: 'number', description, minimum, maximum });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const device = (properties = {}, required = []) => schema({ ...INSTANCE, ...properties }, required);
const READ_ONLY = { readOnlyHint: true, untrustedContentHint: true };

const TOOLS = [
  { name: 'device.accelerometer', description: 'Set a simulated phone’s accelerometer in g. Lying flat, face up, is x 0, y 0, z -1.',
    inputSchema: device({ x: range('Left to right.', -16, 16), y: range('Bottom to top.', -16, 16), z: range('Back to front.', -16, 16) }, ['x', 'y', 'z']), run: sensorTool('accelerometer') },
  { name: 'device.shake', description: 'Shake a simulated phone once. Raises shakeCount by one.', inputSchema: device(), run: sensorTool('shake') },
  { name: 'device.location', description: 'Move a simulated phone to a GPS position.',
    inputSchema: device({ lat: range('Latitude in degrees.', -90, 90), lon: range('Longitude in degrees.', -180, 180), city: text('City name to report.') }, ['lat', 'lon']), run: sensorTool('location') },
  { name: 'device.battery', description: 'Set a simulated phone’s battery.',
    inputSchema: device({ level: range('Charge from 0 (empty) to 1 (full).', 0, 1), charging: { type: 'boolean', description: 'Whether it is plugged in.' } }, ['level']), run: sensorTool('battery') },
  { name: 'device.network', description: 'Set a simulated phone’s network. Offline makes the app’s internet requests fail; the on-device database keeps working.',
    inputSchema: device({ mode: { type: 'string', enum: NETWORK_MODES, description: 'Connection type.' } }, ['mode']), run: sensorTool('network') },
  { name: 'device.camera', description: 'Trigger a camera shutter flash and synthetic photo capture on a simulated phone, updating sensors.lastPhoto.',
    inputSchema: device({ preset: { type: 'string', enum: CAMERA_PRESETS, description: 'Synthetic capture preset: studio, yosemite, or receipt.' } }), run: captureCamera },
  { name: 'device.compass', description: 'Set a simulated phone’s magnetic compass heading (0 to 359 degrees), updating sensors.compass.',
    inputSchema: device({ heading: range('Heading in degrees from 0 (North) to 359.', 0, 359) }, ['heading']), run: setCompass },
  { name: 'device.haptics', description: 'Trigger Taptic Engine haptic feedback on a simulated phone with a subtle bezel micro-pulse.',
    inputSchema: device({ style: { type: 'string', enum: HAPTIC_STYLES, description: 'Haptic feedback style.' } }, ['style']), run: triggerHaptics },
  { name: 'device.biometrics', description: 'Simulate Face ID authentication with a Dynamic Island overlay on a simulated phone.',
    inputSchema: device({ result: { type: 'string', enum: BIOMETRIC_RESULTS, description: 'Authentication outcome: pass or fail.' } }, ['result']), run: triggerBiometrics },
  { name: 'device.push_notification', description: 'Deliver a push notification. Shows an iOS banner on the phone and updates the app’s lastPush.',
    inputSchema: device({ title: text('Notification title.'), body: text('Notification message.') }, ['title', 'body']), run: pushNotification },
  { name: 'device.deep_link', description: 'Open a URL in the app running on a simulated phone.', inputSchema: device({ url: text('URL to open, such as stride://workouts/3.') }, ['url']), run: sensorTool('deep_link') },
  { name: 'device.tap', description: 'Tap a control, or type into a text field by passing payload. Identify it by actionId, by nodeId from device.hierarchy, or by its visible text.',
    inputSchema: device({ actionId: text('The control’s data-action value.'), nodeId: text('A view id from device.hierarchy.'), text: text('Visible label of the control.'), payload: text('Text to enter, or “true” or “false” for a switch.') }), run: tap },
  { name: 'device.hierarchy', description: 'Read the view tree of the app on a simulated phone, with each view’s id, type, text, styles and source line.', inputSchema: device(), annotations: READ_ONLY, run: hierarchy },
  { name: 'db.query', description: 'Run SQL against the in-browser SQLite database the simulated apps use. Can read and change data.', annotations: { untrustedContentHint: true },
    inputSchema: schema({ sql: text('One SQLite statement.') }, ['sql']),
    async run({ sql }) {
      const backend = root.IosCanvasLocalBackend;
      if (!backend) throw new Error('The in-browser database isn’t loaded.');
      await backend.init();
      return check(await backend.querySql(sql), 'The query failed.');
    } },
  { name: 'sim.spawn', description: 'Start another simulated phone running a project.',
    inputSchema: schema({ project: text('Project to run, such as pixgram, weather, pulse-notes or rn-fitness.'), device: { type: 'string', enum: ['pro', 'se'], description: 'iPhone 16 Pro or iPhone SE.' } }, ['project']),
    run: async (args) => check(await requireFleet().spawn(args), 'The simulator didn’t start.') },
  { name: 'sim.list', description: 'List the running simulated phones.', inputSchema: schema({}), annotations: { readOnlyHint: true }, run: async () => ({ instances: await requireFleet().list() }) },
  { name: 'sim.kill', description: 'Close a simulated phone.', inputSchema: schema({ instanceId: text('Simulator to close, from sim.list.') }, ['instanceId']),
    async run({ instanceId }) {
      await findInstance(instanceId);
      check(await fleet.kill(instanceId), 'The simulator didn’t close.');
      sensorsByInstance.delete(instanceId);
      return { instanceId, closed: true };
    } },
];

function validate({ name, inputSchema: { properties, required } }, args) {
  const problems = [];
  for (const key of required) if (args[key] === undefined || args[key] === null) problems.push(`“${key}” is required`);
  for (const [key, value] of Object.entries(args)) {
    const rule = properties[key];
    if (!rule) problems.push(`“${key}” isn’t a parameter`);
    else if (value === undefined || value === null) continue;
    else if (typeof value !== rule.type || Number.isNaN(value)) problems.push(`“${key}” must be a ${rule.type}`);
    else if (rule.enum && !rule.enum.includes(value)) problems.push(`“${key}” must be one of ${rule.enum.join(', ')}`);
    else if (value < rule.minimum || value > rule.maximum) problems.push(`“${key}” must be from ${rule.minimum} to ${rule.maximum}`);
  }
  if (problems.length) throw new Error(`${name}: ${problems.join('; ')}.`);
}

const listTools = () => TOOLS.map(({ name, description, inputSchema, annotations }) => structuredClone({ name, description, inputSchema, ...(annotations && { annotations }) }));

async function invoke(name, args) {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Unknown tool “${name}”. Available: ${TOOLS.map((candidate) => candidate.name).join(', ')}.`);
  const input = args ?? {};
  validate(tool, input);
  return tool.run(Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null)));
}

/* ---------- Browser WebMCP ---------- */

/** Current Chrome puts modelContext on document and takes plain results. Earlier builds used navigator and MCP content blocks. */
async function registerWithBrowser() {
  const current = root.document?.modelContext;
  const context = current ?? root.navigator?.modelContext;
  if (typeof context?.registerTool !== 'function') return;
  for (const { name, description, inputSchema, annotations } of listTools()) {
    const execute = async (input) => {
      const result = await invoke(name, typeof input === 'string' ? JSON.parse(input) : input);
      return current ? result : { content: [{ type: 'text', text: JSON.stringify(result) }] };
    };
    try {
      await context.registerTool({ name, description, inputSchema, ...(annotations && { annotations }), execute });
    } catch (error) {
      console.warn(`Could not register the WebMCP tool ${name}`, error);
    }
  }
}

root.IosCanvasWebMCP = { register(fleetApi) { fleet = fleetApi; }, invoke, listTools, emitSensor, getSensors };
root.__iosCanvasMCP = { listTools, invoke };
registerWithBrowser();

})(typeof window === 'undefined' ? globalThis : window);
