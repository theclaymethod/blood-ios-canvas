'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const DEVICES = {
  pro: { name: 'iPhone 16 Pro', width: 402, height: 874, frameWidth: 434, frameHeight: 906, safeTop: 62, safeBottom: 34 },
  se: { name: 'iPhone SE', width: 375, height: 667, frameWidth: 419, frameHeight: 875, safeTop: 20, safeBottom: 0 },
};

const GPS_CITIES = {
  'San Francisco': { city: 'San Francisco', lat: 37.7749, lon: -122.4194 },
  Tokyo: { city: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  Reykjavik: { city: 'Reykjavik', lat: 64.1466, lon: -21.9426 },
};

const BUILTIN_PROJECTS = [
  { id: 'pixgram', label: 'Pixgram', kind: 'swift' },
  { id: 'weather', label: 'Weather', kind: 'swift' },
  { id: 'pulse-notes', label: 'PulseNotes', kind: 'swift' },
  { id: 'rn-fitness', label: 'Stride (RN)', kind: 'rn' },
];

const STRIDE_FALLBACK_TSX = `import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';

export default function StrideApp({ sensors }) {
  const [steps, setSteps] = useState(4820);
  const [saved, setSaved] = useState(false);

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.title}>Stride</Text>
      <Text style={styles.subtitle}>{sensors?.location?.city || 'San Francisco'}</Text>
      <View style={styles.card}>
        <Text style={styles.metric}>{steps}</Text>
        <Text style={styles.label}>Steps today</Text>
      </View>
      <TouchableOpacity style={styles.button} onPress={() => setSteps(steps + 250)}>
        <Text style={styles.buttonText}>Add 250 Steps</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#0c0d12' },
  title: { fontSize: 28, fontWeight: '700', color: '#ffffff' },
  subtitle: { fontSize: 14, color: '#9ca3af', marginBottom: 18 },
  card: { padding: 20, borderRadius: 16, backgroundColor: '#181b24', marginBottom: 16 },
  metric: { fontSize: 40, fontWeight: '700', color: '#62d087' },
  label: { fontSize: 13, color: '#9ca3af' },
  button: { padding: 14, borderRadius: 12, backgroundColor: '#5b7cff', alignItems: 'center' },
  buttonText: { color: '#ffffff', fontWeight: '600', fontSize: 15 },
});
`;

const EDIT_DELAY = 350;
const INPUT_DELAY = 250;
const HIGHLIGHT_LIMIT = 400_000;

const ui = {
  mode: 'test',
  tab: 'code',
  codeTab: 'swift',
  outline: false,
  zoom: 1,
  fit: true,
};

const fleet = [];
let activeInstanceId = null;
let nextSimNum = 1;
let serverProjects = [];
const collapsed = new Set();

function activeInstance() {
  return fleet.find((inst) => inst.id === activeInstanceId) ?? fleet[0] ?? null;
}

function resolveInstance(id) {
  if (!id) return activeInstance();
  return fleet.find((inst) => inst.id === id) ?? activeInstance();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function icon(id) {
  const template = document.createElement('template');
  template.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#${id}"/></svg>`;
  return template.content.firstChild;
}

const escapeHTML = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ms = (value) => `${value.toFixed(1)}ms`;
const isTime = (value) => typeof value === 'number' && Number.isFinite(value);

function defaultSensors() {
  return {
    accelerometer: { x: 0, y: 0, z: -1 },
    shakeCount: 0,
    location: { ...GPS_CITIES['San Francisco'] },
    battery: { level: 0.84, charging: false },
    network: { mode: 'wifi' },
    compass: { heading: 0, cardinal: 'N' },
    lastPhoto: null,
    lastHaptic: null,
    lastBiometrics: null,
    lastPush: null,
    lastDeepLink: null,
  };
}

/* ---------- Server ---------- */

async function request(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('Can’t reach the Blood server. Check that it’s running, then retry.');
  }
  const text = await response.text();
  if (!response.ok) throw new Error(parseMaybe(text)?.error ?? `The server returned ${response.status} for ${path}.`);
  return text;
}

function parseMaybe(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function normalizeState(raw) {
  const list = (value) => { const parsed = parseMaybe(value); return Array.isArray(parsed) ? parsed : parsed ? [parsed] : []; };
  return {
    ...raw,
    files: raw?.files ?? [],
    html: raw?.html ?? '',
    hierarchy: list(raw?.hierarchy),
    ast: parseMaybe(raw?.ast),
    state: parseMaybe(raw?.state) ?? {},
    diagnostics: list(raw?.diagnostics),
    console: list(raw?.console),
  };
}

let queue = Promise.resolve();
let queued = 0;

/** Requests run one at a time so an older response can never overwrite a newer one. */
function enqueue(buildRequest, beforeApply, targetInst = null) {
  queued++;
  renderStatus();
  queue = queue.then(async () => {
    const pending = buildRequest();
    try {
      if (!pending) return;
      const next = normalizeState(JSON.parse(await request(pending.path, pending.options)));
      beforeApply?.(pending);
      showConnectionError(null);
      const inst = targetInst ?? activeInstance();
      if (inst && inst.kind === 'swift') applyInstanceState(inst, next);
    } catch (error) {
      showConnectionError(error);
    } finally {
      queued--;
      renderStatus();
    }
  });
  return queue;
}

const jsonBody = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function showConnectionError(error) {
  $('#connection').hidden = !error;
  if (!error) return;
  console.error(error);
  $('#connection span').textContent = error.message;
}

const loadState = (inst = activeInstance()) => enqueue(() => ({ path: '/api/state' }), null, inst);

let editTimer;
function putFile(name, inst = activeInstance()) {
  if (!inst) return Promise.resolve();
  if (inst.kind === 'rn') {
    const content = inst.drafts.get(name) ?? inst.rnFiles?.[name];
    if (content !== undefined) {
      inst.rnFiles = { ...(inst.rnFiles ?? {}), [name]: content };
      inst.drafts.delete(name);
      return renderRNInstance(inst);
    }
    return Promise.resolve();
  }
  return enqueue(() => {
    const content = inst.drafts.get(name) ?? inst.state?.files.find((file) => file.name === name)?.content;
    return content === undefined ? null : { path: `/api/files/${encodeURIComponent(name)}`, options: jsonBody('PUT', { content }), content };
  }, ({ content }) => { if (inst.drafts.get(name) === content) inst.drafts.delete(name); }, inst);
}

function flushEdits(inst = activeInstance()) {
  clearTimeout(editTimer);
  editTimer = undefined;
  if (!inst) return;
  for (const name of [...inst.drafts.keys()]) putFile(name, inst);
}

function run() {
  const inst = activeInstance();
  if (!inst) return;
  if (inst.drafts.size) flushEdits(inst);
  else if (inst.kind === 'rn') renderRNInstance(inst);
  else if (inst.activeFile) putFile(inst.activeFile, inst);
  else loadState(inst);
}

let pendingInput = null;
function flushInput() {
  if (!pendingInput) return;
  clearTimeout(pendingInput.timer);
  const { inst, actionId, payload } = pendingInput;
  pendingInput = null;
  postAction(actionId, payload, inst);
}

function postAction(actionId, payload, inst = activeInstance()) {
  if (!inst) return;
  if (inst.kind === 'rn') {
    dispatchRNAction(inst, actionId, payload);
    return;
  }
  enqueue(
    () => ({ path: '/api/action', options: jsonBody('POST', { action_id: actionId, ...(payload !== undefined && { payload }) }) }),
    null,
    inst,
  ).then(() => {
    if (ui.tab === 'device') refreshSqlTables();
  });
}

/* ---------- Fleet & Instance Management ---------- */

function buildPhoneInstanceDOM(inst) {
  const wrapper = el('div', { className: 'phone-instance' });
  wrapper.dataset.instanceId = inst.id;

  const bar = el('div', { className: 'instance-bar' });
  const barLabel = el('span', { className: 'instance-label', textContent: inst.label });
  const closeBtn = el('button', {
    type: 'button',
    className: 'instance-close',
    title: `Close ${inst.label}`,
    'aria-label': `Close ${inst.label}`,
  }, icon('i-close'));
  closeBtn.onclick = (event) => {
    event.stopPropagation();
    killInstance(inst.id);
  };
  bar.append(barLabel, closeBtn);
  bar.onclick = () => focusInstance(inst.id);

  const slot = el('div', { className: 'phone-slot' });
  const phone = el('div', { className: 'phone' });
  phone.dataset.device = inst.device;

  const screen = el('div', { className: 'screen' });
  screen.dataset.appearance = inst.appearance;

  const statusbar = el('div', { className: 'statusbar', 'aria-hidden': 'true' });
  const timeSpan = el('span', { className: 'time', textContent: '12:07' });
  const radios = el('span', { className: 'radios' });
  radios.innerHTML = `
    <svg class="sig-bars" viewBox="0 0 19 12" width="19" height="12"><rect y="8" width="3.2" height="4" rx=".8"/><rect x="5.2" y="5.5" width="3.2" height="6.5" rx=".8"/><rect x="10.4" y="2.8" width="3.2" height="9.2" rx=".8"/><rect x="15.6" width="3.2" height="12" rx=".8"/></svg>
    <span class="net-badge" hidden>5G</span>
    <svg class="wifi-icon" viewBox="0 0 17 12" width="17" height="12"><path d="M8.5 2.4c2.3 0 4.4.9 6 2.4l1.2-1.2a10.3 10.3 0 0 0-14.4 0l1.2 1.2a8.7 8.7 0 0 1 6-2.4zm0 3.8c1.3 0 2.5.5 3.4 1.3l1.2-1.2a6.7 6.7 0 0 0-9.2 0l1.2 1.2c.9-.8 2.1-1.3 3.4-1.3zm0 3.5c-.7 0-1.2.2-1.7.6l1.7 1.7 1.7-1.7c-.5-.4-1-.6-1.7-.6z"/></svg>
    <svg class="bat-icon" viewBox="0 0 27 13" width="27" height="13"><rect x=".5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" opacity=".4"/><rect class="bat-fill" x="2" y="2" width="16.8" height="9" rx="2.5"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2z" opacity=".5"/></svg>
  `;
  statusbar.append(timeSpan, radios);

  const island = el('div', { className: 'island', 'aria-hidden': 'true' });

  const pushBanner = el('div', { className: 'push-banner', role: 'status', 'aria-live': 'polite' });
  const pushIcon = el('div', { className: 'push-icon', textContent: 'i' });
  const pushCopy = el('div', { className: 'push-copy' });
  const pushHead = el('div', { className: 'push-head' });
  const pushTitle = el('span', { className: 'push-title' });
  const pushTime = el('span', { className: 'push-time', textContent: 'now' });
  const pushBody = el('div', { className: 'push-body' });
  pushHead.append(pushTitle, pushTime);
  pushCopy.append(pushHead, pushBody);
  pushBanner.append(pushIcon, pushCopy);
  pushBanner.onclick = (event) => {
    event.stopPropagation();
    pushBanner.classList.remove('visible');
    clearTimeout(inst.pushTimer);
  };

  const appHost = el('div', { className: 'app' });
  appHost.dataset.appearance = inst.appearance;
  appHost.style.colorScheme = inst.appearance;
  const shadow = appHost.attachShadow({ mode: 'open' });
  const shadowStyle = el('style', { textContent: `
    :host { display: block; font: 17px/1.3 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
    *, ::before, ::after { box-sizing: border-box; }
    #root { height: 100%; overflow: hidden auto; scrollbar-width: none; }
    #root * { scrollbar-width: none; }
    [data-action] { cursor: pointer; -webkit-tap-highlight-color: transparent; }
    [data-action]:focus-visible { outline: 2px solid #4d7cff; outline-offset: 1px; }
    :host([data-inspecting]) #root * { cursor: default !important; user-select: none; }
    :host([data-outline]) [data-node-id] { outline: 1px solid rgb(77 124 255 / .55); outline-offset: -1px; }` });
  const phoneRoot = el('div', { id: 'root' });
  shadow.append(shadowStyle, phoneRoot);

  const overlay = el('div', { className: 'overlay', 'aria-hidden': 'true' });
  const homeIndicator = el('div', { className: 'home-indicator', 'aria-hidden': 'true' });
  screen.append(statusbar, island, pushBanner, appHost, overlay, homeIndicator);

  phone.append(
    el('i', { className: 'side action' }),
    el('i', { className: 'side up' }),
    el('i', { className: 'side down' }),
    el('i', { className: 'side power' }),
    screen,
    el('i', { className: 'home-button' }),
  );
  slot.append(phone);
  wrapper.append(bar, slot);

  wrapper.addEventListener('pointerdown', () => {
    if (activeInstanceId !== inst.id) focusInstance(inst.id);
  }, true);

  bindPhoneShadowEvents(inst, appHost, shadow);

  Object.assign(inst, {
    el: wrapper,
    barEl: bar,
    barLabelEl: barLabel,
    closeBtnEl: closeBtn,
    slotEl: slot,
    phoneEl: phone,
    screenEl: screen,
    appHost,
    shadow,
    phoneRoot,
    overlayEl: overlay,
    pushEl: pushBanner,
    pushIconEl: pushIcon,
    pushTitleEl: pushTitle,
    pushBodyEl: pushBody,
    wifiIconEl: $('.wifi-icon', radios),
    netBadgeEl: $('.net-badge', radios),
    sigBarsEl: $('.sig-bars', radios),
    batFillEl: $('.bat-fill', radios),
  });

  updateInstanceStatusbar(inst);
  return wrapper;
}

function bindPhoneShadowEvents(inst, appHost, shadow) {
  shadow.addEventListener('click', (event) => {
    if (activeInstanceId !== inst.id) focusInstance(inst.id);
    if (event.target.closest('a')) event.preventDefault();
    if (!inspecting()) { activate(inst, event.target); return; }
    event.preventDefault();
    const node = event.target.closest('[data-node-id]');
    if (node && inst.nodes.has(node.dataset.nodeId)) select(node.dataset.nodeId, { reveal: false });
  });
  shadow.addEventListener('mousedown', (event) => { if (inspecting()) event.preventDefault(); });
  shadow.addEventListener('submit', (event) => event.preventDefault());
  shadow.addEventListener('keydown', (event) => {
    if (inspecting() || !['Enter', ' '].includes(event.key) || event.target.getAttribute('role') !== 'button' || event.target.localName === 'button') return;
    event.preventDefault();
    activate(inst, event.target);
  });
  shadow.addEventListener('input', (event) => {
    const field = event.target;
    const actionId = fieldAction(field);
    if (!actionId || isToggle(field)) return;
    if (pendingInput && (pendingInput.actionId !== actionId || pendingInput.inst !== inst)) flushInput();
    clearTimeout(pendingInput?.timer);
    pendingInput = { inst, actionId, payload: field.value, timer: setTimeout(flushInput, INPUT_DELAY) };
  });
  shadow.addEventListener('change', (event) => {
    if (isToggle(event.target) && fieldAction(event.target)) postAction(fieldAction(event.target), String(event.target.checked), inst);
    else flushInput();
  });
  shadow.addEventListener('pointermove', (event) => {
    if (!inspecting() || activeInstanceId !== inst.id) return;
    const element = event.target.closest('[data-node-id]');
    setHovered(element ? { id: element.dataset.nodeId, element } : null);
  });
  appHost.addEventListener('pointerleave', () => {
    if (activeInstanceId === inst.id) setHovered(null);
  });
  shadow.addEventListener('scroll', scheduleOverlay, true);
  shadow.addEventListener('load', scheduleOverlay, true);
  shadow.addEventListener('transitionend', scheduleOverlay);
}

function updateInstanceStatusbar(inst) {
  const { battery, network } = inst.sensors;
  const rawLevel = Number(battery?.level ?? 0.84);
  const pct = rawLevel <= 1 ? Math.round(rawLevel * 100) : Math.round(rawLevel);
  const clamped = Math.max(0, Math.min(100, pct));
  const fillWidth = Math.max(1.5, (clamped / 100) * 20);
  const netMode = typeof network === 'string' ? network : (network?.mode ?? 'wifi');
  if (inst.batFillEl) {
    inst.batFillEl.setAttribute('width', fillWidth.toFixed(1));
    inst.batFillEl.style.fill = battery?.charging ? '#34c759' : clamped <= 20 ? '#ff3b30' : 'currentColor';
  }
  if (inst.wifiIconEl && inst.netBadgeEl && inst.sigBarsEl) {
    inst.wifiIconEl.hidden = netMode !== 'wifi';
    inst.netBadgeEl.hidden = netMode !== '5g';
    inst.sigBarsEl.style.opacity = netMode === 'offline' ? '0.25' : '1';
  }
}

function updateFleetChrome() {
  const multi = fleet.length > 1;
  for (const inst of fleet) {
    inst.el.classList.toggle('active', inst.id === activeInstanceId);
    inst.barEl.hidden = !multi;
    inst.closeBtnEl.hidden = !multi;
    const projLabel = formatProjectLabel(inst.projectName || inst.state?.project_name || 'Pixgram');
    inst.barLabelEl.textContent = `${inst.label} · ${projLabel}`;
    inst.appHost.toggleAttribute('data-inspecting', inspecting());
    inst.appHost.toggleAttribute('data-outline', ui.outline);
    if (inst.kind === 'rn' && window.IosCanvasRN?.setInteractive) {
      window.IosCanvasRN.setInteractive(inst.id, !inspecting());
    }
  }
}

function spawnInstance(options = {}) {
  const current = activeInstance();
  const num = nextSimNum++;
  const device = DEVICES[options.device] ? options.device : (current?.device ?? 'pro');
  const appearance = options.appearance === 'dark' || options.appearance === 'light'
    ? options.appearance
    : (current?.appearance ?? 'light');
  const id = options.id || `sim-${num}`;
  const kind = options.kind || (options.project === 'rn-fitness' || options.files ? 'rn' : (current?.kind ?? 'swift'));
  const projectName = options.project || (kind === 'rn' ? 'rn-fitness' : (current?.projectName ?? 'pixgram'));

  const inst = {
    id,
    label: options.label || `Device ${num}`,
    kind,
    projectName,
    device,
    appearance,
    state: null,
    nodes: new Map(),
    drafts: new Map(),
    activeFile: null,
    selectedId: null,
    hovered: null,
    rnFiles: options.files ? { ...options.files } : (kind === 'rn' && current?.rnFiles ? { ...current.rnFiles } : null),
    rnState: {},
    sensors: defaultSensors(),
    pushTimer: null,
  };

  const dom = buildPhoneInstanceDOM(inst);
  $('#fleet').append(dom);
  fleet.push(inst);
  applyDeviceToInstance(inst, inst.device);
  applyAppearanceToInstance(inst, inst.appearance);

  activeInstanceId = inst.id;
  updateFleetChrome();
  if (ui.fit) fitZoom(); else applyZoomToFleet();

  if (inst.kind === 'rn') {
    if (inst.rnFiles) {
      inst.activeFile = Object.keys(inst.rnFiles)[0] ?? 'App.tsx';
      renderRNInstance(inst);
    } else {
      loadBuiltInRNProject(inst, projectName);
    }
  } else if (current?.kind === 'swift' && current.state && !options.project) {
    const cloned = structuredClone(current.state);
    applyInstanceState(inst, cloned);
  } else if (options.project && options.project !== current?.projectName) {
    switchProject(options.project, inst);
  } else {
    loadState(inst);
  }

  focusInstance(inst.id);
  return {
    id: inst.id,
    label: inst.label,
    kind: inst.kind,
    project: inst.projectName,
    device: inst.device,
    appearance: inst.appearance,
  };
}

function killInstance(id) {
  if (fleet.length <= 1) return { ok: false, error: 'Cannot close the last remaining simulator instance.' };
  const index = fleet.findIndex((inst) => inst.id === id);
  if (index === -1) return { ok: false, error: `Unknown simulator instance: ${id}` };
  const [removed] = fleet.splice(index, 1);
  if (removed.kind === 'rn') window.IosCanvasRN?.unmountInstance?.(removed.id);
  clearTimeout(removed.pushTimer);
  removed.el.remove();
  if (activeInstanceId === id) {
    activeInstanceId = fleet[Math.max(0, index - 1)]?.id ?? fleet[0]?.id ?? null;
  }
  updateFleetChrome();
  if (ui.fit) fitZoom(); else applyZoomToFleet();
  if (activeInstance()) syncInspectorToActiveInstance();
  return { ok: true, id, instanceId: id };
}

function listInstances() {
  return fleet.map((inst) => ({
    id: inst.id,
    label: inst.label,
    active: inst.id === activeInstanceId,
    kind: inst.kind,
    project: inst.projectName,
    device: inst.device,
    appearance: inst.appearance,
    sensors: structuredClone(inst.sensors),
  }));
}

function focusInstance(id) {
  const inst = fleet.find((item) => item.id === id);
  if (!inst) return false;
  activeInstanceId = inst.id;
  updateFleetChrome();
  syncInspectorToActiveInstance();
  return true;
}

function syncInspectorToActiveInstance() {
  const inst = activeInstance();
  if (!inst) return;
  $$('[data-device-select]').forEach((select) => { select.value = inst.device; });
  const device = DEVICES[inst.device];
  $('#device-size').textContent = `${device.width} × ${device.height} pt`;
  $$('[data-appearance-switch]').forEach((group) => markChoice(group, inst.appearance));
  $('#code-tab-source').textContent = inst.kind === 'rn' ? 'TSX' : 'Swift';

  renderProjects();
  renderSensorsPanel(inst);
  updateChatTarget();
  if (inst.state) {
    $('#branch-name').textContent = inst.state.branch || 'main';
    renderFiles();
    renderTree();
    renderDiagnostics();
    renderEditor();
    renderTargets();
    renderOutput();
    renderConsole();
    renderStateTable();
    renderInspect();
    renderTiming();
    scheduleOverlay();
    updateDiffStat();
  } else {
    renderFiles();
    renderTree();
    renderEditor();
    renderStateTable();
    renderInspect();
    renderTiming();
  }
}

/* ---------- State Application ---------- */

function applyInstanceState(inst, next) {
  const previous = inst.state;
  inst.state = next;
  if (next.project_name) inst.projectName = next.project_name;
  if (next.projects?.length) serverProjects = next.projects;
  if (!next.files.some((file) => file.name === inst.activeFile)) {
    inst.activeFile = next.files.find((file) => file.name === next.active_file)?.name ?? next.files[0]?.name ?? null;
  }
  indexHierarchy(inst);
  if (inst.selectedId && !inst.nodes.has(inst.selectedId)) inst.selectedId = null;

  if (previous?.html !== next.html) renderPhone(inst);
  if ('dark_mode' in Object(next.state)) {
    applyAppearanceToInstance(inst, String(next.state.dark_mode) === 'true' ? 'dark' : 'light');
  }
  mirrorPulseNotesToSql(inst, previous?.state, next.state);
  updateFleetChrome();

  if (inst.id === activeInstanceId) {
    renderProjects();
    $('#branch-name').textContent = next.branch || 'main';
    $$('[data-appearance-switch]').forEach((group) => markChoice(group, inst.appearance));
    renderFiles();
    if (JSON.stringify(previous?.hierarchy) !== JSON.stringify(next.hierarchy)) renderTree();
    renderDiagnostics();
    renderEditor();
    renderTargets();
    renderOutput();
    renderConsole();
    renderStateTable(previous?.state);
    renderInspect();
    renderTiming();
    scheduleOverlay();
    updateDiffStat();
  }
}

function formatProjectLabel(name) {
  const lower = String(name || '').toLowerCase();
  const match = BUILTIN_PROJECTS.find((p) => p.id === lower);
  if (match) return match.label;
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Pixgram';
}

function renderProjects() {
  const inst = activeInstance();
  const current = (inst?.projectName || inst?.state?.project_name || 'pixgram').toLowerCase();
  const seen = new Set();
  const options = [];
  const add = (id, label) => {
    const key = id.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ id, label: label || formatProjectLabel(id) });
  };
  for (const name of serverProjects) add(name, formatProjectLabel(name));
  for (const p of BUILTIN_PROJECTS) add(p.id, p.label);
  if (current && !seen.has(current)) add(inst.projectName, formatProjectLabel(inst.projectName));

  $('#project').replaceChildren(...options.map(({ id, label }) => el('option', {
    value: id,
    textContent: label,
    selected: id.toLowerCase() === current,
  })));
}

function switchProject(name, inst = activeInstance()) {
  if (!inst) return;
  if (inst.drafts.size) flushEdits(inst);
  flushInput();
  const lower = String(name || '').toLowerCase();
  if (lower === 'rn-fitness' || lower === 'stride (rn)' || lower === 'stride') {
    loadBuiltInRNProject(inst, 'rn-fitness');
    return;
  }
  if (inst.kind === 'rn') {
    window.IosCanvasRN?.unmountInstance?.(inst.id);
    inst.phoneRoot.replaceChildren();
  }
  inst.kind = 'swift';
  inst.projectName = name;
  inst.rnFiles = null;
  inst.activeFile = null;
  collapsed.clear();
  $('#code-tab-source').textContent = 'Swift';
  enqueue(() => ({ path: '/api/project', options: jsonBody('POST', { name }) }), () => {
    inst.activeFile = null;
    collapsed.clear();
  }, inst).then(() => {
    updateFleetChrome();
    renderProjects();
  });
}

function indexHierarchy(inst) {
  inst.nodes = new Map();
  const visit = (node, parent, depth) => {
    if (!node) return;
    const id = String(node.id);
    inst.nodes.set(id, { node, parent, depth });
    for (const child of node.children ?? []) visit(child, id, depth + 1);
  };
  for (const root of inst.state?.hierarchy ?? []) visit(root, null, 0);
}

let diffStatKey;
async function updateDiffStat() {
  const inst = activeInstance();
  const target = $('#diffstat');
  if (!inst || inst.kind === 'rn' || !inst.state) { target.hidden = true; return; }
  const modified = inst.state.files.filter((file) => file.modified);
  const key = `${inst.id}:${JSON.stringify(modified.map((file) => [file.name, file.content]))}`;
  if (key === diffStatKey) return;
  diffStatKey = key;
  if (!modified.length) { target.hidden = true; return; }
  try {
    const patch = await fetchPatch();
    if (key !== diffStatKey) return;
    const lines = patch.split('\n').map(diffLineType);
    $('ins', target).textContent = `+${lines.filter((type) => type === 'add').length}`;
    $('del', target).textContent = `−${lines.filter((type) => type === 'del').length}`;
    target.hidden = false;
  } catch (error) {
    diffStatKey = undefined;
    target.hidden = true;
    console.warn('Could not load the patch summary', error);
  }
}

/* ---------- React Native Sideloading ---------- */

async function loadBuiltInRNProject(inst, projectId = 'rn-fitness') {
  inst.kind = 'rn';
  inst.projectName = projectId;
  inst.rnState = {};
  inst.drafts.clear();
  collapsed.clear();
  $('#code-tab-source').textContent = 'TSX';

  let source = STRIDE_FALLBACK_TSX;
  try {
    const response = await fetch(`/samples/${encodeURIComponent(projectId)}/App.tsx`);
    if (response.ok) {
      const text = await response.text();
      if (text.trim()) source = text;
    }
  } catch {
    // Fallback to inline sample if static file isn't served yet.
  }

  inst.rnFiles = { 'App.tsx': source };
  inst.activeFile = 'App.tsx';
  updateFleetChrome();
  renderProjects();
  await renderRNInstance(inst);
}

async function sideloadRNFile(file, inst = activeInstance()) {
  if (!file || !inst) return;
  const content = await file.text();
  const fileName = file.name || 'App.tsx';
  const rn = window.IosCanvasRN;

  let projectName = fileName.replace(/\.(tsx|jsx|ts|js|json)$/i, '') || 'Sideloaded RN';
  let rnFiles = { [fileName]: content };
  let entry = fileName;

  if (rn && typeof rn.parseSideloadFile === 'function') {
    try {
      const parsed = rn.parseSideloadFile(fileName, content);
      if (parsed?.files?.length) {
        rnFiles = Object.fromEntries(parsed.files.map((f) => [f.name, f.content]));
        entry = parsed.entry || parsed.files[0].name;
        if (parsed.name) projectName = parsed.name;
      }
    } catch (error) {
      console.warn('parseSideloadFile failed, using raw source:', error);
    }
  }

  inst.kind = 'rn';
  inst.projectName = projectName;
  inst.rnFiles = rnFiles;
  inst.rnEntry = entry;
  inst.rnState = {};
  inst.activeFile = entry;
  inst.drafts.clear();
  collapsed.clear();
  focusInstance(inst.id);
  $('#code-tab-source').textContent = 'TSX';
  await renderRNInstance(inst);
  setTab('code');
  setCodeTab('swift');
}

async function renderRNInstance(inst) {
  if (!inst || inst.kind !== 'rn') return;
  const filesMap = inst.rnFiles ?? { 'App.tsx': STRIDE_FALLBACK_TSX };
  const fileList = Object.entries(filesMap).map(([name, content]) => ({
    name,
    content,
    modified: false,
  }));

  const rn = window.IosCanvasRN;
  const start = performance.now();
  let result = null;
  let mountedDirect = false;

  try {
    if (rn && typeof rn.mountInstance === 'function') {
      mountedDirect = true;
      const sourceArg = fileList.length === 1 && fileList[0].name === 'App.tsx'
        ? fileList[0].content
        : fileList;
      result = await rn.mountInstance(inst.phoneRoot, inst.id, sourceArg, {
        sensors: inst.sensors,
        entry: inst.rnEntry || inst.activeFile || fileList[0]?.name,
        onHierarchy: (tree) => {
          if (!inst.state) return;
          inst.state.hierarchy = Array.isArray(tree) ? tree : tree ? [tree] : [];
          indexHierarchy(inst);
          if (inst.id === activeInstanceId) {
            renderTree();
            renderInspect();
            scheduleOverlay();
          }
        },
        onLog: (entry) => {
          if (!inst.state) return;
          inst.state.console = [...(inst.state.console ?? []), entry];
          if (inst.id === activeInstanceId) renderConsole();
        },
        onError: (diagnostic) => {
          if (!inst.state) return;
          inst.state.diagnostics = diagnostic ? (Array.isArray(diagnostic) ? diagnostic : [diagnostic]) : [];
          if (inst.id === activeInstanceId) {
            renderDiagnostics();
            renderStatus();
          }
        },
      });
      if (typeof rn.setInteractive === 'function') rn.setInteractive(inst.id, !inspecting());
    } else if (rn && typeof rn.compileAndRender === 'function') {
      result = await rn.compileAndRender(fileList, inst.rnState, inst.sensors, inst.id);
    } else {
      result = {
        html: `<div style="padding:76px 20px 24px;font-family:-apple-system,system-ui,sans-serif;">
          <h2 style="margin:0 0 8px;font-size:20px;">${escapeHTML(inst.projectName)}</h2>
          <p style="margin:0;opacity:.7;font-size:14px;">React Native runtime (<code>/rn-runtime.js</code>) is loading or unavailable.</p>
        </div>`,
        hierarchy: [{ id: 'rn-root', name: 'View', detail: inst.projectName, children: [] }],
        diagnostics: ['Waiting for /rn-runtime.js (window.IosCanvasRN).'],
        render_ms: performance.now() - start,
      };
    }
  } catch (error) {
    mountedDirect = false;
    result = {
      html: `<div style="padding:76px 20px 24px;color:#ff7a72;font-family:ui-monospace,monospace;font-size:12px;">${escapeHTML(error.message || String(error))}</div>`,
      hierarchy: [],
      diagnostics: [{ file: inst.activeFile || 'App.tsx', message: error.message || String(error), severity: 'error' }],
      render_ms: performance.now() - start,
    };
  }

  applyRNResult(inst, fileList, result, performance.now() - start, mountedDirect);
}

function applyRNResult(inst, fileList, result, fallbackMs, mountedDirect = false) {
  const res = result || {};
  if (res.state && typeof res.state === 'object') inst.rnState = res.state;
  const normalized = normalizeState({
    project_name: inst.projectName,
    branch: 'rn-sideload',
    active_file: inst.activeFile || fileList[0]?.name || 'App.tsx',
    files: fileList,
    html: typeof res.html === 'string' ? res.html : inst.phoneRoot.innerHTML,
    hierarchy: res.hierarchy ?? [],
    ast: res.ast ?? null,
    state: res.state ?? inst.rnState ?? {},
    diagnostics: res.diagnostics ?? [],
    console: res.console ?? inst.state?.console ?? [],
    render_ms: isTime(res.render_ms) ? res.render_ms : fallbackMs,
    compile_ms: isTime(res.compile_ms) ? res.compile_ms : undefined,
    targets: res.targets ?? {},
  });

  const previous = inst.state;
  inst.state = normalized;
  indexHierarchy(inst);
  if (inst.selectedId && !inst.nodes.has(inst.selectedId)) inst.selectedId = null;

  if (!mountedDirect && typeof res.html === 'string' && previous?.html !== res.html) {
    renderPhone(inst);
  }
  updateFleetChrome();

  if (inst.id === activeInstanceId) {
    renderProjects();
    $('#branch-name').textContent = 'rn-sideload';
    renderFiles();
    renderTree();
    renderDiagnostics();
    renderEditor();
    renderTargets();
    renderOutput();
    renderConsole();
    renderStateTable(previous?.state);
    renderInspect();
    renderTiming();
    scheduleOverlay();
    $('#diffstat').hidden = true;
  }
  if (ui.tab === 'device') refreshSqlTables();
}

async function dispatchRNAction(inst, actionId, payload) {
  const rn = window.IosCanvasRN;
  if (!rn) return;
  try {
    let res = null;
    if (typeof rn.dispatchAction === 'function') {
      res = await rn.dispatchAction(inst.id, actionId, payload);
    }
    if (res && (res.html !== undefined || res.hierarchy !== undefined || res.state !== undefined)) {
      const fileList = Object.entries(inst.rnFiles ?? {}).map(([name, content]) => ({ name, content, modified: false }));
      applyRNResult(inst, fileList, res, res.render_ms ?? 1);
    } else {
      await renderRNInstance(inst);
    }
  } catch (error) {
    console.error('RN action failed:', error);
  }
}

/* ---------- Files and Editor ---------- */

function renderFiles() {
  const inst = activeInstance();
  const files = inst?.state?.files ?? [];
  const focused = document.activeElement?.closest?.('#files button')?.dataset.name;
  $('#files').replaceChildren(...files.map((file) => {
    const button = el('button', { type: 'button' }, el('span', { className: 'name', textContent: file.name }));
    button.dataset.name = file.name;
    const isReactFile = /\.(tsx|jsx|ts|js)$/i.test(file.name);
    const fileIcon = icon(isReactFile ? 'i-react' : 'i-swift');
    fileIcon.removeAttribute('class');
    button.prepend(fileIcon);
    button.setAttribute('aria-current', file.name === inst.activeFile);
    if (file.modified || inst.drafts.has(file.name)) {
      button.append(el('abbr', { className: 'modified', title: 'Modified', textContent: 'M' }));
    }
    button.onclick = () => openFile(file.name);
    return el('li', {}, button);
  }));
  if (focused) $$('#files button').find((button) => button.dataset.name === focused)?.focus();
}

function openFile(name, line) {
  const inst = activeInstance();
  if (!inst?.state?.files.some((file) => file.name === name)) return;
  const changed = inst.activeFile !== name;
  if (changed) flushEdits(inst);
  inst.activeFile = name;
  if (changed && inst.kind === 'swift') {
    enqueue(() => (inst.activeFile === name ? { path: `/api/state?file=${encodeURIComponent(name)}` } : null), null, inst);
  }
  setTab('code');
  setCodeTab('swift');
  renderFiles();
  renderEditor();
  updateChatTarget();
  if (changed) $('#code-swift').scrollTo(0, 0);
  revealLine(line);
}

function revealLine(line) {
  const mark = $('#line-mark');
  mark.hidden = !line;
  if (!line) return;
  const code = $('#code-swift');
  const lineHeight = parseFloat(getComputedStyle(code).lineHeight);
  const top = 8 + (line - 1) * lineHeight;
  mark.style.top = `${top}px`;
  code.scrollTo(0, Math.max(0, top - code.clientHeight / 3));
}

const SWIFT_KEYWORDS = new Set('actor as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func get guard if import in indirect init inout internal is lazy let mutating nil open override private protocol public repeat rethrows return self Self set some any static struct subscript super switch throw throws true try typealias var weak where while'.split(' '));
const SOURCE_KEYWORDS = new Set([...SWIFT_KEYWORDS, ...'const export extends from fun function interface new null undefined val when type typeof keyof readonly implements'.split(' ')]);
const SWIFT_TOKENS = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|([@#][A-Za-z_]\w*)|(\.[A-Za-z_]\w*)|(\b\d[\d_]*(?:\.\d+)?)|([A-Za-z_]\w*)/g;
const JSON_TOKENS = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
const HTML_TOKENS = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w-]*)|("[^"]*")|([\w:-]+)(?==")/g;

function highlight(text, pattern, classify) {
  if (text.length > HIGHLIGHT_LIMIT) return escapeHTML(text);
  let html = '';
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const type = classify(match);
    html += escapeHTML(text.slice(last, match.index));
    html += type ? `<span class="${type}">${escapeHTML(match[0])}</span>` : escapeHTML(match[0]);
    last = match.index + match[0].length;
  }
  return html + escapeHTML(text.slice(last));
}

const highlightCode = (text, keywords) => highlight(text, SWIFT_TOKENS, ([, comment, string, attribute, member, number, word]) =>
  comment ? 'c' : string ? 's' : attribute ? 'a' : member ? 'm' : number ? 'n'
    : keywords.has(word) ? 'k' : /^[A-Z]/.test(word) ? 't' : '');
const highlightSwift = (text) => highlightCode(text, SWIFT_KEYWORDS);
const highlightSource = (text) => highlightCode(text, SOURCE_KEYWORDS);
const highlightJSON = (text) => highlight(text, JSON_TOKENS, ([, string, colon, number]) => (string ? (colon ? 'm' : 's') : number ? 'n' : 'k'));
const highlightHTML = (text) => highlight(text, HTML_TOKENS, ([, comment, tag, string]) => (comment ? 'c' : tag ? 'k' : string ? 's' : 'm'));

const lineNumbers = (text) => Array.from({ length: text.split('\n').length }, (_, index) => index + 1).join('\n');

function renderEditor() {
  const inst = activeInstance();
  const file = inst?.state?.files.find((candidate) => candidate.name === inst.activeFile);
  const source = $('#source');
  $('#file-name').textContent = file?.name ?? (inst?.kind === 'rn' ? 'No RN files' : 'No Swift files');
  source.disabled = !file;
  const content = file ? (inst.drafts.get(file.name) ?? file.content) : '';
  const fileKey = `${inst?.id ?? ''}:${file?.name ?? ''}`;
  if (source.value !== content || source.dataset.file !== fileKey) {
    source.value = content;
    source.dataset.file = fileKey;
    $('#line-mark').hidden = true;
    paintEditor();
  }
  renderStatus();
}

function paintEditor() {
  const inst = activeInstance();
  const { value } = $('#source');
  const painter = inst?.kind === 'rn' ? highlightSource : highlightSwift;
  $('#highlight').innerHTML = `${painter(value)}\n`;
  $('#gutter').textContent = lineNumbers(value);
}

function renderStatus() {
  const inst = activeInstance();
  const failed = inst?.state?.diagnostics.some(isError);
  $('#compile-status').textContent = queued ? 'Compiling…'
    : inst?.drafts.size ? 'Edited'
    : failed ? 'Compile failed'
    : isTime(inst?.state?.compile_ms) ? `Compiled in ${ms(inst.state.compile_ms)}`
    : isTime(inst?.state?.render_ms) ? `Rendered in ${ms(inst.state.render_ms)}` : '';
}

$('#source').addEventListener('input', () => {
  const inst = activeInstance();
  if (!inst || !inst.activeFile) return;
  inst.drafts.set(inst.activeFile, $('#source').value);
  $('#line-mark').hidden = true;
  paintEditor();
  renderFiles();
  renderStatus();
  clearTimeout(editTimer);
  editTimer = setTimeout(() => flushEdits(inst), EDIT_DELAY);
});

let tabLeavesEditor = false;
$('#source').addEventListener('keydown', (event) => {
  const source = event.target;
  if (event.key === 'Escape') { tabLeavesEditor = true; return; }
  const insert = (text) => { event.preventDefault(); document.execCommand('insertText', false, text); };
  if (event.key === 'Tab' && !event.shiftKey && !tabLeavesEditor) insert('    ');
  if (event.key === 'Enter' && !event.isComposing && !event.metaKey) {
    const before = source.value.slice(0, source.selectionStart);
    const indent = before.slice(before.lastIndexOf('\n') + 1).match(/^\s*/)[0];
    insert(`\n${indent}${/[{([]\s*$/.test(before) ? '    ' : ''}`);
  }
  if (event.key !== 'Shift') tabLeavesEditor = false;
});

/* ---------- Compiler Output ---------- */

const VOID_TAGS = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));

function formatHTML(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const lines = [];
  const visit = (node, depth) => {
    const pad = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.data.trim();
      if (text) lines.push(pad + text.replace(/\n/g, `\n${pad}`));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.localName;
    const open = `<${tag}${[...node.attributes].map((attribute) => ` ${attribute.name}="${attribute.value.replace(/"/g, '&quot;')}"`).join('')}>`;
    if (VOID_TAGS.has(tag)) lines.push(pad + open);
    else if (!node.children.length && !node.textContent.includes('\n')) lines.push(`${pad}${open}${node.textContent.trim()}</${tag}>`);
    else {
      lines.push(pad + open);
      node.childNodes.forEach((child) => visit(child, depth + 1));
      lines.push(`${pad}</${tag}>`);
    }
  };
  template.content.childNodes.forEach((node) => visit(node, 0));
  return lines.join('\n');
}

let renderedOutput = {};
function renderTargets() {
  const inst = activeInstance();
  for (const button of $$('#code-tabs [data-target]')) {
    button.hidden = !inst?.state?.targets?.[button.dataset.value];
  }
  if ($(`#code-tabs [data-value=${ui.codeTab}]`)?.hidden) setCodeTab('swift');
}

function renderOutput() {
  const inst = activeInstance();
  if (!inst?.state || ui.tab !== 'code' || ui.codeTab === 'swift') return;
  const value = inst.state[ui.codeTab] ?? inst.state.targets?.[ui.codeTab] ?? '';
  const key = `${inst.id}:${ui.codeTab}`;
  if (renderedOutput.key === key && renderedOutput.value === value) return;
  const text = ui.codeTab === 'html' ? formatHTML(value)
    : typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2);
  const paint = { html: highlightHTML, pwa: highlightHTML, ast: highlightJSON }[ui.codeTab] ?? highlightSource;
  $('#output').innerHTML = paint(text);
  $('#output-gutter').textContent = lineNumbers(text);
  if (renderedOutput.key !== key) $('#code-output').scrollTo(0, 0);
  renderedOutput = { key, value };
}

function parseDiagnostic(entry) {
  if (typeof entry !== 'string') return { file: entry.file, line: entry.line, text: entry.message ?? JSON.stringify(entry), severity: entry.severity };
  const location = entry.match(/([\w+-]+\.(?:swift|tsx|jsx|ts|js))(?::(\d+))?/);
  return { file: location?.[1], line: Number(location?.[2]) || undefined, text: entry, severity: /^[^ ]*\s*warning:/i.test(entry) ? 'warning' : 'error' };
}
const isError = (entry) => parseDiagnostic(entry).severity !== 'warning';

function renderDiagnostics() {
  const inst = activeInstance();
  const diagnostics = inst?.state?.diagnostics ?? [];
  const banner = $('#diagnostics');
  const failed = diagnostics.some(isError);
  banner.hidden = !diagnostics.length;
  banner.classList.toggle('warning', !failed);
  $('#tab-console').classList.toggle('has-errors', failed);
  banner.replaceChildren(...diagnostics.map((entry) => {
    const { file, line, text } = parseDiagnostic(entry);
    const label = typeof entry !== 'string' && file ? `${file}${line ? `:${line}` : ''}: ${text}` : text;
    if (!inst.state.files.some((candidate) => candidate.name === file)) return el('p', { textContent: label });
    return el('button', { type: 'button', textContent: label, onclick: () => openFile(file, line) });
  }));
}

function renderConsole() {
  const inst = activeInstance();
  const entries = inst?.state?.console ?? [];
  const panel = $('#panel-console');
  const pinned = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 24;
  const text = (entry) => (typeof entry === 'string' ? entry : entry.message ?? JSON.stringify(entry));
  $('#console').replaceChildren(...(entries.length
    ? entries.map((entry) => el('li', { textContent: text(entry), className: /\berror\b/i.test(entry.level ?? text(entry)) ? 'error' : '' }))
    : [el('li', { className: 'note', textContent: 'No output yet. In Test mode, tap a control on the phone to run its action.' })]));
  if (pinned) panel.scrollTop = panel.scrollHeight;
}

function renderStateTable(previous) {
  const inst = activeInstance();
  const show = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  const entries = Object.entries(inst?.state?.state ?? {});
  $('#state tbody').replaceChildren(...(entries.length ? entries.map(([key, value]) => {
    const row = el('tr', {}, el('td', { textContent: key }), el('td', { textContent: show(value) }));
    row.classList.toggle('changed', Boolean(previous) && show(previous[key]) !== show(value));
    return row;
  }) : [el('tr', {}, el('td', { className: 'note', colSpan: 2, textContent: 'This project has no @State values.' }))]));
}

function renderTiming() {
  const inst = activeInstance();
  $('#timing').textContent = [['render', inst?.state?.render_ms], ['compile', inst?.state?.compile_ms]]
    .filter(([, value]) => isTime(value)).map(([label, value]) => `${label} ${ms(value)}`).join(' · ');
}

/* ---------- View Hierarchy ---------- */

const NODE_ICONS = [
  [/^(LazyV|V)(Stack|Grid)$|^List$|^Form$|^View$/, 't-vstack'], [/^(LazyH|H)(Stack|Grid)$|^TabView$/, 't-hstack'], [/^ZStack$/, 't-zstack'],
  [/^(Text|Label)$/, 't-text'], [/Image$/, 't-image'], [/^(Button|NavigationLink|Toggle|Link|Menu|TouchableOpacity|Pressable)$/, 't-button'],
  [/^(Spacer|Divider)$/, 't-spacer'], [/^ScrollView$|^FlatList$/, 't-scroll'], [/^(TextField|TextEditor|SecureField|TextInput)$/, 't-input'],
];
const isCustom = (node) => Boolean(node.custom);
const nodeIcon = (node) => (isCustom(node) ? 't-view' : NODE_ICONS.find(([pattern]) => pattern.test(node.name))?.[1] ?? 't-box');

function visibleRows(inst) {
  const rows = [];
  const visit = (node, depth) => {
    rows.push({ node, depth });
    if (!collapsed.has(String(node.id))) for (const child of node.children ?? []) visit(child, depth + 1);
  };
  for (const root of inst?.state?.hierarchy ?? []) visit(root, 0);
  return rows;
}

function renderTree() {
  const inst = activeInstance();
  const tree = $('#tree');
  const focused = document.activeElement?.closest?.('.node')?.dataset.id;
  const rows = visibleRows(inst);
  if (!rows.length) { tree.replaceChildren(el('p', { className: 'empty', textContent: 'No views to show.' })); return; }
  const tabStop = [focused, inst?.selectedId].find((id) => id && rows.some(({ node }) => String(node.id) === id)) ?? String(rows[0].node.id);
  tree.replaceChildren(...rows.map(({ node, depth }) => {
    const id = String(node.id);
    const row = el('div', { className: `node${isCustom(node) ? ' custom' : ''}`, tabIndex: id === tabStop ? 0 : -1 },
      el('span', { className: 'twisty' }), icon(nodeIcon(node)), el('span', { textContent: node.name }));
    if (node.detail) row.append(el('span', { className: 'label', textContent: `“${node.detail}”` }));
    row.dataset.id = id;
    row.style.paddingLeft = `${depth * 12}px`;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', depth + 1);
    row.setAttribute('aria-selected', id === inst.selectedId);
    if (node.children?.length) row.setAttribute('aria-expanded', !collapsed.has(id));
    return row;
  }));
  if (focused) rowFor(focused)?.focus({ preventScroll: true });
}

const rowFor = (id) => $$('#tree .node').find((row) => row.dataset.id === id);

function setCollapsed(id, value) {
  if (value) collapsed.add(id); else collapsed.delete(id);
  renderTree();
}

function select(id, { inspect = true, reveal = true } = {}) {
  const inst = activeInstance();
  if (!inst) return;
  inst.selectedId = id;
  for (let parent = inst.nodes.get(id)?.parent; parent; parent = inst.nodes.get(parent)?.parent) collapsed.delete(parent);
  renderTree();
  renderInspect();
  if (inspect && id) setTab('inspect');
  if (id) {
    const row = rowFor(id);
    const tree = $('#tree');
    if (row && (row.offsetTop < tree.scrollTop + tree.offsetTop || row.offsetTop + 24 > tree.scrollTop + tree.offsetTop + tree.clientHeight)) {
      tree.scrollTop = row.offsetTop - tree.offsetTop - tree.clientHeight / 2;
    }
    if (reveal) revealInPhone(elementsFor(inst, id)[0]);
  }
  scheduleOverlay();
}

$('#tree').addEventListener('click', (event) => {
  const row = event.target.closest('.node');
  if (!row) return;
  const { id } = row.dataset;
  if (event.target.closest('.twisty') && row.hasAttribute('aria-expanded')) setCollapsed(id, !collapsed.has(id));
  else select(id);
  rowFor(id)?.focus({ preventScroll: true });
});
$('#tree').addEventListener('pointerover', (event) => {
  const inst = activeInstance();
  const id = event.target.closest('.node')?.dataset.id;
  setHovered(id && inst ? { id, element: elementsFor(inst, id)[0] } : null);
});
$('#tree').addEventListener('pointerleave', () => setHovered(null));
$('#tree').addEventListener('keydown', (event) => {
  const inst = activeInstance();
  const id = event.target.closest('.node')?.dataset.id;
  if (!id || !inst) return;
  const rows = $$('#tree .node');
  const index = rows.indexOf(rowFor(id));
  const entry = inst.nodes.get(id);
  if (!entry) return;
  const { node, parent } = entry;
  const hasChildren = Boolean(node.children?.length);
  const focus = (target) => {
    if (!target) return;
    rows.forEach((row) => { row.tabIndex = -1; });
    target.tabIndex = 0;
    target.focus();
  };
  const keys = {
    ArrowDown: () => focus(rows[index + 1]),
    ArrowUp: () => focus(rows[index - 1]),
    Home: () => focus(rows[0]),
    End: () => focus(rows.at(-1)),
    ArrowRight: () => (hasChildren && collapsed.has(id) ? setCollapsed(id, false) : hasChildren && focus(rows[index + 1])),
    ArrowLeft: () => (hasChildren && !collapsed.has(id) ? setCollapsed(id, true) : parent && focus(rowFor(parent))),
    Enter: () => select(id),
    ' ': () => select(id),
  };
  if (!keys[event.key]) return;
  event.preventDefault();
  keys[event.key]();
});

function renderInspect() {
  const inst = activeInstance();
  const panel = $('#panel-inspect');
  const entry = inst?.nodes.get(inst.selectedId);
  if (!entry) {
    panel.replaceChildren(el('p', { className: 'note', textContent: 'Select a view in the hierarchy, or click one on the phone in Design mode.' }));
    return;
  }
  const { node, parent } = entry;
  const field = (name, value) => el('div', { className: 'field' }, el('span', { textContent: name }), value);
  const fields = el('div', { className: 'fields' });
  if (node.file) {
    const location = `${node.file}${node.line ? `:${node.line}` : ''}`;
    fields.append(field('Source', el('button', { type: 'button', className: 'link', title: `Open ${location}`, textContent: location, onclick: () => openFile(node.file, node.line) })));
  }
  if (parent) fields.append(field('Parent', el('button', { type: 'button', className: 'link', textContent: inst.nodes.get(parent).node.name, onclick: () => select(parent) })));
  const element = elementsFor(inst, inst.selectedId)[0];
  const rect = element && localRect(inst, element);
  if (rect) fields.append(field('Size', el('span', { textContent: `${Math.round(rect.width)} × ${Math.round(rect.height)} pt` })));
  if (element?.dataset.action) fields.append(field('Action', el('code', { textContent: element.dataset.action })));

  const modifiers = (node.modifiers ?? []).map((modifier) => {
    if (typeof modifier === 'string') return modifier.startsWith('.') ? modifier : `.${modifier}`;
    const args = Array.isArray(modifier.args) ? modifier.args.join(', ') : modifier.args ?? '';
    return `.${modifier.name}(${args})`;
  });
  panel.replaceChildren(
    el('h2', { textContent: node.name }),
    ...(node.detail ? [el('p', { className: 'content', textContent: `“${node.detail}”` })] : []),
    fields,
    el('h3', { textContent: 'Modifiers' }),
    modifiers.length ? el('ul', { className: 'modifiers' }, ...modifiers.map((text) => el('li', { textContent: text })))
      : el('p', { className: 'note', textContent: 'No modifiers on this view.' }),
  );
}

/* ---------- Phone Rendering & DOM Morph ---------- */

const inspecting = () => ui.mode !== 'test';
const elementsFor = (inst, id) => (inst && id ? $$(`[data-node-id="${CSS.escape(id)}"]`, inst.phoneRoot) : []);
const isField = (node) => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement;
const fieldAction = (field) => (field.dataset.bind ? `bind:${field.dataset.bind}` : field.dataset.action);
const isToggle = (node) => node instanceof HTMLInputElement && ['checkbox', 'radio'].includes(node.type);

function renderPhone(inst) {
  if (!inst?.state) return;
  const template = document.createElement('template');
  template.innerHTML = inst.state.html;
  for (const node of $$('*', template.content)) {
    if (node.localName === 'script') { node.remove(); continue; }
    for (const { name } of [...node.attributes]) if (name.startsWith('on')) node.removeAttribute(name);
    if (node.dataset?.action && !node.matches('button, a[href], input, textarea, select')) {
      node.setAttribute('role', 'button');
      node.setAttribute('tabindex', '0');
    }
  }
  morphChildren(inst.phoneRoot, template.content, inst.shadow);
}

/** Patches the live DOM in place, keeping scroll position, focus and loaded images across renders. */
function morphChildren(current, next, shadow) {
  const keyOf = (node) => node.dataset?.nodeId;
  const compatible = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b) && a.dataset?.view === b.dataset?.view;
  const remaining = new Set(current.childNodes);
  let cursor = current.firstChild;
  for (const incoming of [...next.childNodes]) {
    let match = cursor && remaining.has(cursor) && compatible(cursor, incoming) ? cursor : null;
    if (!match && keyOf(incoming)) match = [...remaining].find((node) => compatible(node, incoming));
    if (!match) { current.insertBefore(incoming, cursor); continue; }
    remaining.delete(match);
    if (match === cursor) cursor = cursor.nextSibling;
    else current.insertBefore(match, cursor);
    morphNode(match, incoming, shadow);
  }
  for (const node of remaining) node.remove();
}

function morphNode(current, next, shadow) {
  if (current.nodeType !== Node.ELEMENT_NODE) {
    if (current.data !== next.data) current.data = next.data;
    return;
  }
  for (const { name } of [...current.attributes]) if (!next.hasAttribute(name)) current.removeAttribute(name);
  for (const { name, value } of next.attributes) if (current.getAttribute(name) !== value) current.setAttribute(name, value);
  morphChildren(current, next, shadow);
  if (!isField(current)) return;
  const typing = shadow.activeElement === current && (pendingInput || queued > 1);
  if (isToggle(current)) current.checked = next.checked;
  else if (!typing && current.value !== next.value) current.value = next.value;
}

function activate(inst, target) {
  const control = target.closest('[data-action]');
  if (!control || control.matches(':disabled, [aria-disabled=true]') || isField(control)) return;
  if (inst.drafts.size) flushEdits(inst);
  flushInput();
  const source = elementsFor(inst, control.dataset.payloadFrom)[0];
  const field = source && (isField(source) ? source : $('input, textarea, select', source));
  postAction(control.dataset.action, field ? field.value : control.dataset.payload, inst);
}

/* ---------- Selection Overlay ---------- */

function setHovered(next) {
  const inst = activeInstance();
  if (!inst) return;
  if (inst.hovered?.id === next?.id && inst.hovered?.element === next?.element) return;
  inst.hovered = next;
  $$('#tree .node').forEach((row) => row.classList.toggle('hovered', row.dataset.id === next?.id));
  scheduleOverlay();
}

/** Views rendered with display: contents have no box of their own, so their contents are measured instead. */
function viewRect(element) {
  const box = element.getBoundingClientRect();
  if (box.width || box.height) return box;
  const rects = [...element.children].map(viewRect).filter(Boolean);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

/** Bounds in phone points, relative to the screen. */
function localRect(inst, element) {
  const rect = viewRect(element);
  if (!rect) return null;
  const origin = inst.screenEl.getBoundingClientRect();
  return {
    left: (rect.left - origin.left) / ui.zoom,
    top: (rect.top - origin.top) / ui.zoom,
    width: rect.width / ui.zoom,
    height: rect.height / ui.zoom,
  };
}

let overlayFrame;
function scheduleOverlay() {
  overlayFrame ??= requestAnimationFrame(() => { overlayFrame = undefined; drawOverlay(); });
}

function drawOverlay() {
  for (const inst of fleet) {
    if (inst.id !== activeInstanceId) {
      inst.overlayEl.replaceChildren();
      continue;
    }
    const boxes = [];
    const add = (element, id, selected, labelled) => {
      const rect = element?.isConnected && localRect(inst, element);
      if (!rect) return;
      const box = el('div', { className: `box${selected ? ' selected' : ''}${rect.top < 24 ? ' inside' : ''}` });
      for (const side of ['left', 'top', 'width', 'height']) box.style[side] = `${rect[side]}px`;
      if (labelled) box.append(el('span', { textContent: inst.nodes.get(id)?.node.name ?? element.dataset.view ?? '' }));
      boxes.push(box);
    };
    elementsFor(inst, inst.selectedId).forEach((element, index) => add(element, inst.selectedId, true, index === 0));
    if (inst.hovered && inst.hovered.id !== inst.selectedId) add(inst.hovered.element, inst.hovered.id, false, true);
    inst.overlayEl.replaceChildren(...boxes);
  }
}

function revealInPhone(element) {
  for (let parent = element?.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent);
    const box = parent.getBoundingClientRect();
    const rect = viewRect(element);
    if (!rect) return;
    if (/auto|scroll/.test(overflowY) && (rect.top < box.top || rect.bottom > box.bottom)) parent.scrollTop += (rect.top - box.top) / ui.zoom - 24;
    if (/auto|scroll/.test(overflowX) && (rect.left < box.left || rect.right > box.right)) parent.scrollLeft += (rect.left - box.left) / ui.zoom - 24;
  }
}

/* ---------- Device, Appearance & Zoom ---------- */

function applyDeviceToInstance(inst, id) {
  inst.device = id;
  const device = DEVICES[id];
  inst.phoneEl.dataset.device = id;
  inst.appHost.style.setProperty('--safe-top', `${device.safeTop}px`);
  inst.appHost.style.setProperty('--safe-bottom', `${device.safeBottom}px`);
}

function setDevice(id) {
  const inst = activeInstance();
  if (!inst || !DEVICES[id]) return;
  applyDeviceToInstance(inst, id);
  $$('[data-device-select]').forEach((select) => { select.value = id; });
  const device = DEVICES[id];
  $('#device-size').textContent = `${device.width} × ${device.height} pt`;
  if (ui.fit) fitZoom(); else applyZoomToFleet();
  if (inst.state) renderInspect();
}

function applyAppearanceToInstance(inst, value) {
  inst.appearance = value;
  inst.screenEl.dataset.appearance = value;
  inst.appHost.dataset.appearance = value;
  inst.appHost.style.colorScheme = value;
}

function setAppearance(value) {
  const inst = activeInstance();
  if (!inst) return;
  applyAppearanceToInstance(inst, value);
  $$('[data-appearance-switch]').forEach((group) => markChoice(group, value));
  if (inst.kind === 'swift' && inst.state && 'dark_mode' in Object(inst.state.state)) {
    postAction(`set:dark_mode=${value === 'dark'}`, undefined, inst);
  } else if (inst.kind === 'rn') {
    renderRNInstance(inst);
  }
}

function applyZoomToFleet() {
  for (const inst of fleet) {
    const device = DEVICES[inst.device];
    inst.phoneEl.style.transform = `scale(${ui.zoom})`;
    inst.slotEl.style.width = `${device.frameWidth * ui.zoom}px`;
    inst.slotEl.style.height = `${device.frameHeight * ui.zoom}px`;
  }
  $('#zoom-value').textContent = `${Math.round(ui.zoom * 100)}%`;
  scheduleOverlay();
}

function setZoom(value) {
  ui.zoom = Math.min(2, Math.max(0.25, value));
  applyZoomToFleet();
}

function fitZoom() {
  if (!fleet.length) return;
  const canvas = $('#canvas');
  const chrome = $('.device-bar').offsetHeight + $('#timing').offsetHeight + (fleet.length > 1 ? 52 : 24);
  const width = Math.max(200, canvas.offsetWidth - 48 - Math.max(0, fleet.length - 1) * 28);
  const height = Math.max(200, canvas.offsetHeight - 38 - chrome);
  const totalFrameWidth = fleet.reduce((sum, inst) => sum + DEVICES[inst.device].frameWidth, 0);
  const maxFrameHeight = Math.max(...fleet.map((inst) => DEVICES[inst.device].frameHeight));
  ui.fit = true;
  setZoom(Math.min(1, width / totalFrameWidth, height / maxFrameHeight));
}

function stepZoom(delta) {
  ui.fit = false;
  setZoom(Math.round((ui.zoom + delta) * 20) / 20);
}

$('#zoom-out').onclick = () => stepZoom(-0.05);
$('#zoom-in').onclick = () => stepZoom(0.05);
$('#zoom-fit').onclick = fitZoom;
$('#canvas').addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  ui.fit = false;
  setZoom(ui.zoom * Math.exp(-event.deltaY / 200));
}, { passive: false });
new ResizeObserver(() => { if (ui.fit) fitZoom(); else scheduleOverlay(); }).observe($('#canvas'));

/* ---------- Sensors, Push & Device Actions ---------- */

function renderSensorsPanel(inst) {
  if (!inst) return;
  const { accelerometer, location, battery, network } = inst.sensors;
  $('#accel-x').value = accelerometer.x;
  $('#accel-x-val').textContent = Number(accelerometer.x).toFixed(1);
  $('#accel-y').value = accelerometer.y;
  $('#accel-y-val').textContent = Number(accelerometer.y).toFixed(1);
  $('#accel-z').value = accelerometer.z;
  $('#accel-z-val').textContent = Number(accelerometer.z).toFixed(1);

  $$('#gps-presets button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.city === location?.city);
  });

  const rawLevel = Number(battery?.level ?? 0.84);
  const pct = rawLevel <= 1 ? Math.round(rawLevel * 100) : Math.round(rawLevel);
  $('#battery-level').value = pct;
  $('#battery-val').textContent = `${pct}%`;
  $('#battery-charging').checked = Boolean(battery?.charging);

  const netMode = typeof network === 'string' ? network : (network?.mode ?? 'wifi');
  markChoice($('#network-mode'), netMode);

  const heading = Math.round(Number(inst.sensors.compass?.heading ?? 0));
  const cardinal = inst.sensors.compass?.cardinal ?? headingToCardinal(heading);
  $('#compass-heading').value = heading;
  $('#compass-val').textContent = `${heading}° ${cardinal}`;
}

const COMPASS_CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const headingToCardinal = (deg) => COMPASS_CARDINALS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

function animateShake(inst) {
  inst.phoneEl.classList.remove('shaking');
  void inst.phoneEl.offsetWidth;
  inst.phoneEl.classList.add('shaking');
  setTimeout(() => inst.phoneEl.classList.remove('shaking'), 480);
}

function animateHaptic(inst, style = 'medium') {
  const cls = `haptic-${['light', 'medium', 'heavy', 'success'].includes(style) ? style : 'medium'}`;
  inst.phoneEl.classList.remove('haptic-light', 'haptic-medium', 'haptic-heavy', 'haptic-success');
  void inst.phoneEl.offsetWidth;
  inst.phoneEl.classList.add(cls);
  setTimeout(() => inst.phoneEl.classList.remove(cls), 320);
}

function appendConsoleEntry(inst, message) {
  if (!inst) return;
  if (inst.state) {
    inst.state.console = [...(inst.state.console ?? []), message];
    if (inst.id === activeInstanceId) renderConsole();
  } else {
    console.info(message);
  }
}

function showLocalPushBanner(inst, title, body) {
  const pushTitle = title || formatProjectLabel(inst.projectName || 'iOS Canvas');
  const pushBody = body || 'New notification received.';
  inst.pushIconEl.textContent = pushTitle.charAt(0).toUpperCase() || 'i';
  inst.pushTitleEl.textContent = pushTitle;
  inst.pushBodyEl.textContent = pushBody;
  inst.pushEl.classList.add('visible');
  clearTimeout(inst.pushTimer);
  inst.pushTimer = setTimeout(() => inst.pushEl.classList.remove('visible'), 4500);
}

function handleSwiftShake(inst) {
  const undoNode = inst.phoneRoot.querySelector('[aria-label="Undo delete"]');
  if (undoNode) {
    activate(inst, undoNode);
    return;
  }
  postAction('sensor:shake', String(Date.now()), inst);
}

function mirrorPulseNotesToSql(inst, prevState, nextState) {
  if (!window.IosCanvasLocalBackend) return;
  if (String(inst.projectName || '').toLowerCase() !== 'pulse-notes') return;
  const parseList = (val) => {
    if (Array.isArray(val)) return val;
    if (typeof val === 'string') {
      const parsed = parseMaybe(val);
      return Array.isArray(parsed) ? parsed : [];
    }
    return [];
  };
  const prevDrafts = parseList(prevState?.drafts);
  const nextDrafts = parseList(nextState?.drafts);
  if (nextDrafts.length <= prevDrafts.length) return;
  const prevSet = new Set(prevDrafts.map(String));
  const added = nextDrafts.map(String).filter((item) => item && !prevSet.has(item));
  if (!added.length) return;
  Promise.all(added.map((title) => fetch('/api/db/notes', jsonBody('POST', { title, body: '' })).catch(() => {})))
    .then(() => { if (ui.tab === 'device') refreshSqlTables(); });
}

function handleBridgeSensors(instanceId, sensors, event) {
  const inst = resolveInstance(instanceId);
  if (!inst) return;
  if (sensors && typeof sensors === 'object') {
    inst.sensors = { ...inst.sensors, ...sensors };
  }
  updateInstanceStatusbar(inst);
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  if (event?.type === 'shake') {
    animateShake(inst);
    if (inst.kind === 'swift') handleSwiftShake(inst);
  }
  if (event?.type === 'haptics') {
    animateHaptic(inst, event.style);
    appendConsoleEntry(inst, `[haptics] ${event.style || 'medium'} feedback`);
  }
  if (event?.type === 'camera' && sensors?.lastPhoto) {
    appendConsoleEntry(inst, `[camera] captured ${sensors.lastPhoto.preset} (${sensors.lastPhoto.resolution})`);
  }
  if (event?.type === 'biometrics') {
    appendConsoleEntry(inst, `[biometrics] Face ID ${event.result === 'fail' ? 'not recognized' : 'authenticated'}`);
  }
  if (event?.type === 'deep_link' && inst.kind === 'swift') {
    postAction('deep_link', event.url || '', inst);
  }
}

function emitSensorEvent(inst, eventPayload) {
  if (window.IosCanvasWebMCP?.emitSensor) {
    const updated = window.IosCanvasWebMCP.emitSensor(inst.id, eventPayload);
    if (updated && typeof updated === 'object') inst.sensors = { ...inst.sensors, ...updated };
    return;
  }
  if (inst.kind === 'rn') {
    if (window.IosCanvasRN?.updateSensors) window.IosCanvasRN.updateSensors(inst.id, inst.sensors);
    else renderRNInstance(inst);
  }
}

function triggerShake(instanceId) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const ts = Date.now();
  inst.sensors.shakeCount = (inst.sensors.shakeCount || 0) + 1;
  animateShake(inst);

  if (window.IosCanvasWebMCP?.emitSensor) {
    emitSensorEvent(inst, { type: 'shake' });
  } else {
    if (inst.kind === 'swift') handleSwiftShake(inst);
    else if (inst.kind === 'rn') dispatchRNAction(inst, 'sensor:shake', { timestamp: ts });
  }
  return { ok: true, instanceId: inst.id, event: 'shake', shakeCount: inst.sensors.shakeCount };
}

function setAccelerometer(instanceId, { x, y, z } = {}) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const next = {
    x: x !== undefined ? Number(x) : inst.sensors.accelerometer.x,
    y: y !== undefined ? Number(y) : inst.sensors.accelerometer.y,
    z: z !== undefined ? Number(z) : inst.sensors.accelerometer.z,
  };
  inst.sensors.accelerometer = next;
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  emitSensorEvent(inst, { type: 'accelerometer', ...next });
  return { ok: true, instanceId: inst.id, accelerometer: next };
}

function setLocation(instanceId, { city, lat, lon, lng } = {}) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const preset = city && GPS_CITIES[city] ? GPS_CITIES[city] : null;
  const resolvedLon = lon !== undefined ? Number(lon) : (lng !== undefined ? Number(lng) : (preset?.lon ?? inst.sensors.location.lon));
  const next = {
    city: city ?? preset?.city ?? inst.sensors.location.city,
    lat: lat !== undefined ? Number(lat) : (preset?.lat ?? inst.sensors.location.lat),
    lon: resolvedLon,
  };
  inst.sensors.location = next;
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  emitSensorEvent(inst, { type: 'location', ...next });
  return { ok: true, instanceId: inst.id, location: next };
}

function setBattery(instanceId, { level, charging } = {}) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  let normalized = inst.sensors.battery.level;
  if (level !== undefined) {
    const n = Number(level);
    normalized = n > 1 ? Math.max(0, Math.min(1, n / 100)) : Math.max(0, Math.min(1, n));
  }
  const next = {
    level: normalized,
    charging: charging !== undefined ? Boolean(charging) : inst.sensors.battery.charging,
  };
  inst.sensors.battery = next;
  updateInstanceStatusbar(inst);
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  emitSensorEvent(inst, { type: 'battery', ...next });
  return { ok: true, instanceId: inst.id, battery: next };
}

function setNetwork(instanceId, modeOrObj) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const raw = typeof modeOrObj === 'string' ? modeOrObj : (modeOrObj?.mode ?? modeOrObj?.network ?? 'wifi');
  const mode = ['wifi', '5g', 'offline'].includes(String(raw).toLowerCase()) ? String(raw).toLowerCase() : 'wifi';
  inst.sensors.network = { mode };
  updateInstanceStatusbar(inst);
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  emitSensorEvent(inst, { type: 'network', mode });
  return { ok: true, instanceId: inst.id, network: { mode } };
}

function setCompassHeading(instanceId, heading) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const normalized = Math.round(((Number(heading) % 360) + 360) % 360) % 360;
  const next = { heading: normalized, cardinal: headingToCardinal(normalized) };
  inst.sensors.compass = next;
  if (inst.id === activeInstanceId) renderSensorsPanel(inst);
  if (window.IosCanvasWebMCP?.invoke) {
    window.IosCanvasWebMCP.invoke('device.compass', { instanceId: inst.id, heading: normalized }).catch(() => {});
  } else {
    emitSensorEvent(inst, { type: 'compass', heading: normalized });
  }
  return { ok: true, instanceId: inst.id, compass: next };
}

function triggerCameraCapture(instanceId, preset = 'studio') {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  if (window.IosCanvasWebMCP?.invoke) {
    window.IosCanvasWebMCP.invoke('device.camera', { instanceId: inst.id, preset }).catch(() => {});
  } else {
    emitSensorEvent(inst, { type: 'camera', preset });
  }
  return { ok: true, instanceId: inst.id, preset };
}

function triggerHapticFeedback(instanceId, style = 'medium') {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  if (window.IosCanvasWebMCP?.invoke) {
    window.IosCanvasWebMCP.invoke('device.haptics', { instanceId: inst.id, style }).catch(() => {});
  } else {
    animateHaptic(inst, style);
    appendConsoleEntry(inst, `[haptics] ${style} feedback`);
    emitSensorEvent(inst, { type: 'haptics', style });
  }
  return { ok: true, instanceId: inst.id, style };
}

function triggerBiometricAuth(instanceId, result = 'pass') {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  if (window.IosCanvasWebMCP?.invoke) {
    window.IosCanvasWebMCP.invoke('device.biometrics', { instanceId: inst.id, result }).catch(() => {});
  } else {
    emitSensorEvent(inst, { type: 'biometrics', result });
  }
  return { ok: true, instanceId: inst.id, result };
}

function sendPushNotification(instanceId, { title, body, app } = {}) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const pushTitle = title || formatProjectLabel(app || inst.projectName || 'iOS Canvas');
  const pushBody = body || 'New notification received.';
  const payload = { title: pushTitle, body: pushBody, at: Date.now() };
  inst.sensors.lastPush = payload;

  if (window.IosCanvasWebMCP?.invoke) {
    window.IosCanvasWebMCP.invoke('device.push_notification', {
      instanceId: inst.id,
      title: pushTitle,
      body: pushBody,
    }).catch(() => showLocalPushBanner(inst, pushTitle, pushBody));
  } else {
    showLocalPushBanner(inst, pushTitle, pushBody);
    emitSensorEvent(inst, { type: 'push', title: pushTitle, body: pushBody });
  }
  return { ok: true, instanceId: inst.id, notification: payload };
}

function openDeepLink(instanceId, urlOrObj) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  const url = typeof urlOrObj === 'string' ? urlOrObj : (urlOrObj?.url ?? '');
  inst.sensors.lastDeepLink = { url, at: Date.now() };
  emitSensorEvent(inst, { type: 'deep_link', url });
  if (!window.IosCanvasWebMCP?.emitSensor) {
    if (inst.kind === 'swift') postAction('deep_link', url, inst);
    else dispatchRNAction(inst, 'deep_link', { url });
  }
  return { ok: true, instanceId: inst.id, url };
}

function tapInInstance(instanceId, target = {}) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  let control = null;
  if (target.actionId || target.action) {
    const id = target.actionId || target.action;
    control = $(`[data-action="${CSS.escape(id)}"]`, inst.phoneRoot);
    if (!control) {
      postAction(id, target.payload, inst);
      return { ok: true, id: inst.id, action: id };
    }
  } else if (target.nodeId) {
    control = elementsFor(inst, String(target.nodeId))[0];
  } else if (target.selector) {
    control = $(target.selector, inst.phoneRoot);
  } else if (target.text) {
    const needle = String(target.text).toLowerCase();
    control = $$('[data-action], button, [role="button"]', inst.phoneRoot)
      .find((node) => node.textContent.trim().toLowerCase().includes(needle));
  }
  if (!control) return { ok: false, error: 'Matching element not found.' };
  activate(inst, control);
  return { ok: true, id: inst.id, tapped: control.dataset.action || control.textContent.trim() };
}

function getInstanceHierarchy(instanceId) {
  const inst = resolveInstance(instanceId);
  if (!inst) return { ok: false, error: 'No simulator instance.' };
  return {
    ok: true,
    id: inst.id,
    project: inst.projectName,
    kind: inst.kind,
    hierarchy: inst.state?.hierarchy ?? [],
    state: inst.state?.state ?? {},
  };
}

$('#sensor-shake').onclick = () => triggerShake();
for (const axis of ['x', 'y', 'z']) {
  $(`#accel-${axis}`).addEventListener('input', (event) => {
    setAccelerometer(null, { [axis]: parseFloat(event.target.value) });
  });
}
$('#gps-presets').addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-city]');
  if (!btn) return;
  setLocation(null, {
    city: btn.dataset.city,
    lat: parseFloat(btn.dataset.lat),
    lon: parseFloat(btn.dataset.lng),
  });
});
$('#battery-level').addEventListener('input', (event) => {
  setBattery(null, { level: parseInt(event.target.value, 10) / 100 });
});
$('#battery-charging').addEventListener('change', (event) => {
  setBattery(null, { charging: event.target.checked });
});
bindChoices($('#network-mode'), (mode) => setNetwork(null, mode));
$('#compass-heading').addEventListener('input', (event) => {
  setCompassHeading(null, parseInt(event.target.value, 10));
});
$('#camera-presets').addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-preset]');
  if (btn) triggerCameraCapture(null, btn.dataset.preset);
});
$('#haptic-presets').addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-style]');
  if (btn) triggerHapticFeedback(null, btn.dataset.style);
});
$('#biometric-presets').addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-result]');
  if (btn) triggerBiometricAuth(null, btn.dataset.result);
});
$('#push-form').addEventListener('submit', (event) => {
  event.preventDefault();
  sendPushNotification(null, {
    title: $('#push-title').value.trim(),
    body: $('#push-body').value.trim(),
  });
});

/* ---------- In-Browser SQLite Inspector ---------- */

let sqlReady = false;
async function ensureSqlBackend() {
  const backend = window.IosCanvasLocalBackend;
  if (!backend) return null;
  if (!sqlReady && typeof backend.init === 'function') {
    await backend.init();
    sqlReady = true;
  }
  return backend;
}

async function refreshSqlTables() {
  const tablesEl = $('#sql-tables');
  const statusEl = $('#sql-status');
  const backend = await ensureSqlBackend();
  if (!backend) {
    tablesEl.replaceChildren();
    statusEl.className = 'sql-status';
    statusEl.textContent = 'Local SQLite runtime (/sqlite-runtime.js) not loaded.';
    return;
  }
  try {
    const res = await backend.listTables();
    const tables = res?.tables ?? [];
    if (!tables.length) {
      tablesEl.replaceChildren(el('span', { className: 'note', textContent: 'No tables yet.' }));
    } else {
      tablesEl.replaceChildren(...tables.map((t) => el('button', {
        type: 'button',
        className: 'button small',
        textContent: `${t.name} (${t.count ?? t.rows?.length ?? 0})`,
        onclick: () => {
          $('#sql-input').value = `SELECT * FROM ${t.name}`;
          runSqlQuery();
        },
      })));
    }
  } catch (error) {
    statusEl.className = 'sql-status error';
    statusEl.textContent = error.message || String(error);
  }
}

async function runSqlQuery() {
  const sql = $('#sql-input').value.trim();
  const statusEl = $('#sql-status');
  const thead = $('#sql-results thead');
  const tbody = $('#sql-results tbody');
  if (!sql) return;

  const backend = await ensureSqlBackend();
  if (!backend) {
    statusEl.className = 'sql-status error';
    statusEl.textContent = 'Local SQLite runtime not available.';
    return;
  }
  try {
    const res = await backend.querySql(sql);
    if (res && res.ok === false) {
      statusEl.className = 'sql-status error';
      statusEl.textContent = res.error || 'Query failed.';
      thead.replaceChildren();
      tbody.replaceChildren();
      return;
    }
    const rows = res?.rows ?? [];
    const columns = res?.columns?.length ? res.columns : (rows[0] ? Object.keys(rows[0]) : []);
    statusEl.className = 'sql-status';
    const timing = isTime(res?.duration_ms) ? ` · ${ms(res.duration_ms)}` : '';
    statusEl.textContent = `${rows.length} row${rows.length === 1 ? '' : 's'}${res?.changes ? ` · ${res.changes} changed` : ''}${timing}`;

    if (columns.length) {
      thead.replaceChildren(el('tr', {}, ...columns.map((col) => el('th', { textContent: col }))));
      tbody.replaceChildren(...(rows.length
        ? rows.map((row) => el('tr', {}, ...columns.map((col) => {
          const val = Array.isArray(row) ? row[columns.indexOf(col)] : row[col];
          return el('td', { textContent: val === null || val === undefined ? 'NULL' : String(val) });
        })))
        : [el('tr', {}, el('td', { colSpan: columns.length, className: 'note', textContent: 'Empty result set.' }))]));
    } else {
      thead.replaceChildren();
      tbody.replaceChildren();
    }
    refreshSqlTables();
  } catch (error) {
    statusEl.className = 'sql-status error';
    statusEl.textContent = error.message || String(error);
  }
}

$('#sql-form').addEventListener('submit', (event) => {
  event.preventDefault();
  runSqlQuery();
});
$('#sql-refresh').onclick = () => {
  refreshSqlTables();
  runSqlQuery();
};
$('#sql-reset').onclick = async () => {
  const backend = await ensureSqlBackend();
  if (!backend) return;
  await backend.resetDb();
  await refreshSqlTables();
  await runSqlQuery();
};

/* ---------- WebMCP Bridge Wiring ---------- */

const DEFAULT_TOOL_ARGS = {
  'sim.spawn': { project: 'rn-fitness' },
  'sim.list': {},
  'sim.kill': {},
  'device.shake': {},
  'device.accelerometer': { x: 0.4, y: -0.9, z: 0.2 },
  'device.location': { city: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  'device.battery': { level: 0.42, charging: true },
  'device.network': { mode: '5g' },
  'device.camera': { preset: 'yosemite' },
  'device.compass': { heading: 135 },
  'device.haptics': { style: 'success' },
  'device.biometrics': { result: 'pass' },
  'device.push_notification': { title: 'iOS Canvas', body: 'Hello from WebMCP' },
  'device.deep_link': { url: 'ioscanvas://open/home' },
  'device.tap': {},
  'device.hierarchy': {},
};

const fleetApi = {
  list: () => fleet.map((inst) => ({
    instanceId: inst.id,
    id: inst.id,
    label: inst.label,
    project: inst.projectName,
    device: inst.device,
    kind: inst.kind === 'rn' ? 'react-native' : 'swiftui',
    active: inst.id === activeInstanceId,
  })),
  spawn: (opts = {}) => {
    const res = spawnInstance(opts);
    return { instanceId: res.id, ...res };
  },
  kill: (id) => killInstance(id),
  focus: (id) => focusInstance(id),
  getInstance: (id) => resolveInstance(id),
  getScreen: (id) => resolveInstance(id)?.screenEl ?? null,
  getRoot: (id) => resolveInstance(id)?.shadow ?? null,
  getHierarchy: (id) => resolveInstance(id)?.state?.hierarchy ?? [],
  dispatchAction: (id, actionId, payload) => {
    const inst = resolveInstance(id);
    if (!inst) return { ok: false, error: 'No simulator instance.' };
    postAction(actionId, payload, inst);
    return { ok: true, instanceId: inst.id, actionId };
  },
  onSensors: (id, sensors, event) => handleBridgeSensors(id, sensors, event),
  shake: (id) => triggerShake(id),
  setAccelerometer: (id, vals) => setAccelerometer(id, vals),
  setLocation: (id, vals) => setLocation(id, vals),
  setBattery: (id, vals) => setBattery(id, vals),
  setNetwork: (id, mode) => setNetwork(id, mode),
  pushNotification: (id, payload) => sendPushNotification(id, payload),
  deepLink: (id, url) => openDeepLink(id, url),
  tap: (id, target) => tapInInstance(id, target),
  getSensors: (id) => resolveInstance(id)?.sensors ?? null,
};

function initWebMCP() {
  if (window.IosCanvasWebMCP?.register) {
    try {
      window.IosCanvasWebMCP.register(fleetApi);
    } catch (error) {
      console.warn('WebMCP register failed:', error);
    }
  }
  renderWebMCPPanel();
}

function renderWebMCPPanel() {
  const listEl = $('#webmcp-tools');
  const countEl = $('#webmcp-count');
  const outputEl = $('#webmcp-output');
  const bridge = window.IosCanvasWebMCP || window.__iosCanvasMCP;
  const tools = bridge?.listTools?.() ?? Object.keys(DEFAULT_TOOL_ARGS).map((name) => ({ name }));

  countEl.textContent = `${tools.length} tools`;
  listEl.replaceChildren(...tools.map((tool) => {
    const name = typeof tool === 'string' ? tool : tool.name;
    const runBtn = el('button', {
      type: 'button',
      className: 'button small',
      textContent: 'Run',
      onclick: async () => {
        const args = { ...(DEFAULT_TOOL_ARGS[name] ?? {}) };
        if (name === 'sim.kill' && fleet.length > 1) args.instanceId = fleet.at(-1).id;
        else if (activeInstanceId && name.startsWith('device.')) args.instanceId = activeInstanceId;
        try {
          const res = bridge?.invoke
            ? await bridge.invoke(name, args)
            : await invokeFallbackTool(name, args);
          outputEl.hidden = false;
          outputEl.textContent = `${name} -> ${JSON.stringify(res, null, 2)}`;
        } catch (error) {
          outputEl.hidden = false;
          outputEl.textContent = `${name} error: ${error.message || String(error)}`;
        }
      },
    });
    return el('li', { className: 'mcp-item' }, el('code', { textContent: name }), runBtn);
  }));
}

function invokeFallbackTool(name, args = {}) {
  const id = args.instanceId ?? args.id ?? null;
  switch (name) {
    case 'sim.spawn': return fleetApi.spawn(args);
    case 'sim.list': return fleetApi.list();
    case 'sim.kill': return fleetApi.kill(id);
    case 'device.shake': return fleetApi.shake(id);
    case 'device.accelerometer': return fleetApi.setAccelerometer(id, args);
    case 'device.location': return fleetApi.setLocation(id, args);
    case 'device.battery': return fleetApi.setBattery(id, args);
    case 'device.network': return fleetApi.setNetwork(id, args);
    case 'device.camera': return triggerCameraCapture(id, args.preset);
    case 'device.compass': return setCompassHeading(id, args.heading);
    case 'device.haptics': return triggerHapticFeedback(id, args.style);
    case 'device.biometrics': return triggerBiometricAuth(id, args.result);
    case 'device.push_notification': return fleetApi.pushNotification(id, args);
    case 'device.deep_link': return fleetApi.deepLink(id, args);
    case 'device.tap': return fleetApi.tap(id, args);
    case 'device.hierarchy': return fleetApi.getHierarchy(id);
    default: return { ok: false, error: `Unknown tool: ${name}` };
  }
}

/* ---------- Codex CLI Chat Bridge ---------- */

const chatState = {
  status: 'checking',
  statusText: 'Checking Codex CLI…',
  mode: 'edit',
  autoApply: false,
  busy: false,
  messages: [],
};

function formatDuration(durationMs) {
  if (!isTime(durationMs)) return '';
  return durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${Math.round(durationMs)}ms`;
}

function setChatStatus(state, text) {
  chatState.status = state;
  chatState.statusText = text;
  const elStatus = $('#chat-status');
  if (elStatus) elStatus.dataset.state = state;
  const elText = $('#chat-status-text');
  if (elText) elText.textContent = text;
}

async function checkChatStatus() {
  setChatStatus('checking', 'Checking Codex CLI…');
  try {
    const response = await fetch('/api/chat/status', { headers: { Accept: 'application/json' } });
    const raw = await response.text();
    const data = parseMaybe(raw);
    if (!response.ok || typeof data !== 'object' || data === null) {
      setChatStatus('offline', 'Local macOS app required for Codex CLI');
      return;
    }
    const available = data.codex_available === true || data.available === true || data.ready === true;
    if (available) {
      const modelSuffix = data.model ? ` · ${data.model}` : '';
      setChatStatus('ready', `Codex CLI ready${modelSuffix}`);
    } else {
      setChatStatus('offline', data.error || 'Local macOS app required for Codex CLI');
    }
  } catch {
    setChatStatus('offline', 'Local macOS app required for Codex CLI');
  }
}

function getActiveFileContext(inst = activeInstance()) {
  if (!inst) return { fileName: null, content: '' };
  if (inst.kind === 'rn') {
    const fileName = inst.activeFile || Object.keys(inst.rnFiles ?? {})[0] || 'App.tsx';
    const content = inst.drafts.get(fileName) ?? inst.rnFiles?.[fileName] ?? '';
    return { fileName, content };
  }
  const fileName = inst.activeFile || inst.state?.files?.[0]?.name || null;
  const fileObj = inst.state?.files?.find((file) => file.name === fileName);
  const content = fileName ? (inst.drafts.get(fileName) ?? fileObj?.content ?? '') : '';
  return { fileName, content };
}

function updateChatTarget() {
  const inst = activeInstance();
  const { fileName } = getActiveFileContext(inst);
  const targetEl = $('#chat-target');
  const inputEl = $('#chat-input');
  if (targetEl) {
    targetEl.textContent = chatState.mode === 'edit'
      ? (fileName ? `Target: ${fileName}` : 'No active file')
      : `Context: ${formatProjectLabel(inst?.projectName || 'Pixgram')}`;
  }
  if (inputEl) {
    inputEl.placeholder = chatState.mode === 'edit'
      ? (fileName ? `Describe a change to ${fileName}… (⌘↵ to send)` : 'Describe a change to the active file… (⌘↵ to send)')
      : 'Ask a question about this app… (⌘↵ to send)';
  }
}

async function applyChatCode(message) {
  const inst = resolveInstance(message.instanceId) ?? activeInstance();
  if (!inst || typeof message.updatedContent !== 'string') return;
  const { fileName: fallbackFile } = getActiveFileContext(inst);
  const targetFile = message.targetFile || fallbackFile;
  if (!targetFile) return;

  inst.activeFile = targetFile;
  if (inst.kind === 'rn') {
    inst.rnFiles = { ...(inst.rnFiles ?? {}), [targetFile]: message.updatedContent };
    inst.drafts.delete(targetFile);
    renderEditor();
    await renderRNInstance(inst);
  } else {
    inst.drafts.set(targetFile, message.updatedContent);
    renderFiles();
    renderEditor();
    await putFile(targetFile, inst);
  }
  message.applied = true;
  renderChatMessages();
}

function renderChatMessages() {
  const list = $('#chat-messages');
  if (!list) return;
  if (!chatState.messages.length) {
    list.replaceChildren(el('li', {
      className: 'chat-empty',
      textContent: 'Ask Codex CLI to edit the active SwiftUI or React Native file, or switch to Ask mode to inspect the project.',
    }));
    return;
  }
  list.replaceChildren(...chatState.messages.map((msg) => {
    const item = el('li', { className: `chat-msg ${msg.role}${msg.error ? ' error' : ''}` });
    if (msg.text) item.append(el('div', { className: 'chat-body', textContent: msg.text }));
    if (msg.updatedContent) {
      const preview = msg.updatedContent.split('\n').slice(0, 14).join('\n');
      const truncated = msg.updatedContent.split('\n').length > 14 ? `${preview}\n…` : preview;
      item.append(el('pre', { className: 'chat-code', textContent: truncated }));
      const applyBtn = el('button', {
        type: 'button',
        className: `button small ${msg.applied ? 'active' : 'primary'}`,
        textContent: msg.applied ? 'Applied to simulator' : 'Apply to simulator',
        onclick: () => applyChatCode(msg),
      });
      item.append(el('div', { className: 'chat-actions' }, applyBtn));
    }
    const metaParts = [];
    if (msg.model) metaParts.push(msg.model);
    if (isTime(msg.durationMs)) metaParts.push(formatDuration(msg.durationMs));
    if (msg.targetFile && msg.role === 'user' && msg.mode === 'edit') metaParts.push(msg.targetFile);
    if (metaParts.length) {
      item.append(el('div', { className: 'chat-meta' }, el('span', { textContent: metaParts.join(' · ') })));
    }
    return item;
  }));
  list.scrollTop = list.scrollHeight;
}

async function sendChatPrompt() {
  if (chatState.busy) return;
  const input = $('#chat-input');
  const prompt = input.value.trim();
  if (!prompt) return;

  const inst = activeInstance();
  const { fileName, content } = getActiveFileContext(inst);
  const mode = chatState.mode;
  const project = inst?.projectName || inst?.state?.project_name || 'pixgram';

  input.value = '';
  chatState.messages.push({ role: 'user', text: prompt, mode, targetFile: fileName });
  chatState.busy = true;
  $('#chat-send').disabled = true;
  const pendingMsg = { role: 'assistant', text: 'Running Codex CLI…' };
  chatState.messages.push(pendingMsg);
  renderChatMessages();

  const started = performance.now();
  try {
    const response = await fetch('/api/chat', jsonBody('POST', {
      prompt,
      project,
      ...(fileName && { active_file: fileName }),
      ...(content && { file_content: content }),
      mode,
    }));
    const raw = await response.text();
    const data = parseMaybe(raw);
    const elapsed = performance.now() - started;

    if (!response.ok || typeof data !== 'object' || data === null) {
      pendingMsg.error = true;
      pendingMsg.text = (typeof data === 'object' && data?.error)
        ? data.error
        : 'Local macOS app required for Codex CLI.';
      pendingMsg.durationMs = elapsed;
    } else if (data.ok === false) {
      pendingMsg.error = true;
      pendingMsg.text = data.error || data.reply || 'Codex CLI returned an error.';
      pendingMsg.model = data.model;
      pendingMsg.durationMs = isTime(data.duration_ms) ? data.duration_ms : elapsed;
    } else {
      pendingMsg.text = data.reply || (data.updated_content ? `Updated ${fileName || 'active file'}.` : 'Done.');
      pendingMsg.model = data.model;
      pendingMsg.durationMs = isTime(data.duration_ms) ? data.duration_ms : elapsed;
      if (typeof data.updated_content === 'string' && data.updated_content.trim()) {
        pendingMsg.updatedContent = data.updated_content;
        pendingMsg.targetFile = fileName;
        pendingMsg.instanceId = inst?.id;
        if (chatState.autoApply) await applyChatCode(pendingMsg);
      }
      if (chatState.status !== 'ready') {
        const suffix = data.model ? ` · ${data.model}` : '';
        setChatStatus('ready', `Codex CLI ready${suffix}`);
      }
    }
  } catch {
    pendingMsg.error = true;
    pendingMsg.text = 'Could not reach /api/chat. Start the local macOS app or Blood server to use Codex CLI.';
    pendingMsg.durationMs = performance.now() - started;
  } finally {
    chatState.busy = false;
    $('#chat-send').disabled = false;
    renderChatMessages();
  }
}

bindChoices($('#chat-mode'), (mode) => {
  chatState.mode = mode;
  markChoice($('#chat-mode'), mode);
  updateChatTarget();
});
$('#chat-auto-apply').addEventListener('change', (event) => {
  chatState.autoApply = event.target.checked;
});
$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  sendChatPrompt();
});
$('#chat-input').addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    sendChatPrompt();
  }
});

/* ---------- Tabs and Modes ---------- */

function markChoice(group, value) {
  const attribute = group.getAttribute('role') === 'tablist' ? 'aria-selected' : 'aria-checked';
  for (const button of $$('[data-value]', group)) {
    const active = button.dataset.value === value;
    button.setAttribute(attribute, active);
    button.tabIndex = active ? 0 : -1;
  }
}

function bindChoices(group, onChange) {
  group.addEventListener('click', (event) => {
    const button = event.target.closest('[data-value]');
    if (button) onChange(button.dataset.value);
  });
  group.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = $$('[data-value]:not([hidden])', group);
    const next = buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length];
    onChange(next.dataset.value);
    next.focus();
  });
}

function setTab(tab) {
  ui.tab = tab;
  markChoice($('#tabs'), tab);
  for (const name of ['code', 'inspect', 'console', 'chat', 'device']) $(`#panel-${name}`).hidden = name !== tab;
  if (tab === 'console') $('#panel-console').scrollTop = $('#panel-console').scrollHeight;
  if (tab === 'chat') {
    updateChatTarget();
    renderChatMessages();
    if (chatState.status === 'checking') checkChatStatus();
  }
  if (tab === 'device') {
    refreshSqlTables();
    renderWebMCPPanel();
  }
  renderOutput();
}

function setCodeTab(tab) {
  ui.codeTab = tab;
  markChoice($('#code-tabs'), tab);
  $('#code-swift').hidden = tab !== 'swift';
  $('#code-output').hidden = tab === 'swift';
  renderOutput();
}

function setMode(mode) {
  ui.mode = mode;
  markChoice($('#modes'), mode);
  updateFleetChrome();
  setHovered(null);
  if (mode === 'test' && activeInstance()?.state) select(null);
}

markChoice($('#runtime'), 'blood');
bindChoices($('#runtime'), (mode) => {
  const linux = mode === 'unkernel';
  markChoice($('#runtime'), mode);
  document.body.classList.toggle('linux-mode', linux);
  $('.workspace').hidden = linux;
  $('#linux').hidden = !linux;
  if (linux) window.openLinuxConsole();
});
bindChoices($('#modes'), (mode) => {
  setMode(mode);
  if (mode === 'debug') setTab('console');
  if (mode === 'design') setTab('inspect');
});
bindChoices($('#tabs'), setTab);
bindChoices($('#code-tabs'), setCodeTab);
$$('[data-appearance-switch]').forEach((group) => bindChoices(group, setAppearance));
$$('[data-device-select]').forEach((select) => {
  select.append(...Object.entries(DEVICES).map(([value, { name }]) => el('option', { value, textContent: name })));
  select.onchange = () => setDevice(select.value);
});
$('#outline').onclick = () => {
  ui.outline = !ui.outline;
  $('#outline').setAttribute('aria-pressed', ui.outline);
  updateFleetChrome();
};

/* ---------- Drag & Drop RN Sideloading ---------- */

let dragDepth = 0;
const canvasSection = $('.canvas');
canvasSection.addEventListener('dragenter', (event) => {
  if (![...event.dataTransfer.types].includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  $('#drop-overlay').hidden = false;
});
canvasSection.addEventListener('dragover', (event) => {
  if (![...event.dataTransfer.types].includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
canvasSection.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $('#drop-overlay').hidden = true;
});
canvasSection.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  const file = [...(event.dataTransfer?.files ?? [])].find((f) => /\.(tsx|jsx|ts|js|json)$/i.test(f.name));
  if (!file) return;
  const droppedCard = event.target.closest?.('.phone-instance');
  const targetInst = droppedCard ? resolveInstance(droppedCard.dataset.instanceId) : activeInstance();
  sideloadRNFile(file, targetInst);
});

$('#sideload-rn').onclick = () => $('#rn-file-input').click();
$('#rn-file-input').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  if (file) sideloadRNFile(file, activeInstance());
  event.target.value = '';
});
$('#add-device').onclick = () => spawnInstance();

/* ---------- Toolbar Actions ---------- */

async function fetchPatch() {
  const patch = parseMaybe(await request('/api/patch'));
  return typeof patch === 'string' ? patch : patch.patch ?? '';
}

function diffLineType(line) {
  if (/^(---|\+\+\+|diff |index )/.test(line)) return 'head';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  return line.startsWith('-') ? 'del' : '';
}

let patchText = '';
async function openPatch() {
  const inst = activeInstance();
  if (inst?.drafts.size) flushEdits(inst);
  await queue;
  try {
    patchText = await fetchPatch();
  } catch (error) {
    showConnectionError(error);
    return;
  }
  const empty = !patchText.trim();
  $('#patch').innerHTML = empty ? 'No changes to export. Edit a Swift file first.'
    : patchText.split('\n').map((line) => `<span class="${diffLineType(line)}">${escapeHTML(line)}</span>`).join('\n');
  $('#copy-patch').disabled = empty;
  $('#copy-patch').textContent = 'Copy diff';
  $('#patch-dialog').showModal();
}

$('#copy-patch').onclick = async () => {
  try {
    await navigator.clipboard.writeText(patchText);
    $('#copy-patch').textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren($('#patch'));
    $('#copy-patch').textContent = 'Press ⌘C to copy';
  }
};

function reset() {
  const inst = activeInstance();
  clearTimeout(editTimer);
  clearTimeout(pendingInput?.timer);
  pendingInput = null;
  if (!inst) return;
  if (inst.kind === 'rn') {
    loadBuiltInRNProject(inst, 'rn-fitness');
    return;
  }
  enqueue(() => ({ path: '/api/reset', options: { method: 'POST' } }), () => inst.drafts.clear(), inst);
}

$('#project').onchange = (event) => switchProject(event.target.value);
$('#run').onclick = run;
$('#export').onclick = openPatch;
$('#retry').onclick = () => {
  const inst = activeInstance();
  if (inst?.drafts.size) flushEdits(inst);
  else loadState(inst);
};
$('#reset').onclick = () => {
  const inst = activeInstance();
  const changed = new Set([...(inst?.drafts.keys() ?? []), ...(inst?.state?.files ?? []).filter((file) => file.modified).map((file) => file.name)]);
  if (!changed.size) { reset(); return; }
  $('#reset-message').textContent = `This discards your edits to ${changed.size === 1 ? [...changed][0] : `${changed.size} files`} and restores the app’s starting state.`;
  $('#reset-dialog').showModal();
};
$('#confirm-reset').onclick = () => { $('#reset-dialog').close(); reset(); };
$$('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => {
  if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
}));

document.addEventListener('keydown', (event) => {
  if (!$('#linux').hidden) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    run();
  }
  const inst = activeInstance();
  if (event.key === 'Escape' && inst?.selectedId && !$('dialog[open]') && event.target.id !== 'source') select(null);
});

/* ---------- Bootstrap ---------- */

if ('serviceWorker' in navigator && !window.IosCanvasLocalBackend) {
  navigator.serviceWorker.register('/sw-backend.js').catch(() => {});
}

setTab('code');
setCodeTab('swift');
setMode('test');
spawnInstance({ id: 'sim-1', label: 'Device 1', kind: 'swift', project: 'pixgram', device: 'pro', appearance: 'light' });
initWebMCP();
checkChatStatus();
renderChatMessages();
ensureSqlBackend().then(() => refreshSqlTables()).catch(() => {});
