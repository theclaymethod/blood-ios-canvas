'use strict';

/**
 * Device and simulator tools for AI agents. The same tools are registered with the browser's WebMCP API when
 * it exists and exposed as window.__iosCanvasMCP for page automation. app.js supplies the live fleet through
 * window.IosCanvasWebMCP.register(fleetApi).
 */
(function (root) {

const SENSOR_DEFAULTS = {
  accelerometer: { x: 0, y: 0, z: -1 }, shakeCount: 0, location: { lat: 37.7749, lon: -122.4194, city: 'San Francisco' },
  battery: { level: 1, charging: false }, network: { mode: 'wifi' }, lastPush: null, lastDeepLink: null,
};
const NETWORK_MODES = ['wifi', '5g', 'offline'];
const BANNER_TIME = 5000;

const sensorsByInstance = new Map();
const banners = new WeakMap();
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
  const { accelerometer, location, battery, network } = { ...SENSOR_DEFAULTS, ...fleet?.getSensors?.(instanceId) };
  return { ...SENSOR_DEFAULTS, accelerometer, location, battery, network };
}

const getSensors = (instanceId) => structuredClone(sensorsByInstance.get(instanceId) ?? initialSensors(instanceId));

const number = (value, name) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`“${name}” must be a number.`);
  return parsed;
};
const optional = (value, previous, name) => (value === undefined ? previous : number(value, name));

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
