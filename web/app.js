'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const DEVICES = {
  pro: { name: 'iPhone 16 Pro', width: 402, height: 874, frameWidth: 434, frameHeight: 906, safeTop: 62, safeBottom: 34 },
  se: { name: 'iPhone SE', width: 375, height: 667, frameWidth: 419, frameHeight: 875, safeTop: 20, safeBottom: 0 },
};
const EDIT_DELAY = 350;
const INPUT_DELAY = 250;
const HIGHLIGHT_LIMIT = 400_000;

const ui = {
  mode: 'test', tab: 'code', codeTab: 'swift', device: 'pro', appearance: 'light',
  outline: false, zoom: 1, fit: true, activeFile: null, selectedId: null, hovered: null,
};
let state = null;
let nodes = new Map();
const collapsed = new Set();
const drafts = new Map();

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

const escapeHTML = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ms = (value) => `${value.toFixed(1)}ms`;
const isTime = (value) => typeof value === 'number' && Number.isFinite(value);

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
    files: raw.files ?? [],
    html: raw.html ?? '',
    hierarchy: list(raw.hierarchy),
    ast: parseMaybe(raw.ast),
    state: parseMaybe(raw.state) ?? {},
    diagnostics: list(raw.diagnostics),
    console: list(raw.console),
  };
}

let queue = Promise.resolve();
let queued = 0;

/** Requests run one at a time so an older response can never overwrite a newer one. */
function enqueue(buildRequest, beforeApply) {
  queued++;
  renderStatus();
  queue = queue.then(async () => {
    const pending = buildRequest();
    try {
      if (!pending) return;
      const next = normalizeState(JSON.parse(await request(pending.path, pending.options)));
      beforeApply?.(pending);
      showConnectionError(null);
      applyState(next);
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

const loadState = () => enqueue(() => ({ path: '/api/state' }));

let editTimer;
function putFile(name) {
  return enqueue(() => {
    const content = drafts.get(name) ?? state?.files.find((file) => file.name === name)?.content;
    return content === undefined ? null : { path: `/api/files/${encodeURIComponent(name)}`, options: jsonBody('PUT', { content }), content };
  }, ({ content }) => { if (drafts.get(name) === content) drafts.delete(name); });
}

function flushEdits() {
  clearTimeout(editTimer);
  editTimer = undefined;
  for (const name of drafts.keys()) putFile(name);
}

function run() {
  if (drafts.size) flushEdits();
  else if (ui.activeFile) putFile(ui.activeFile);
  else loadState();
}

let pendingInput = null;
function flushInput() {
  if (!pendingInput) return;
  clearTimeout(pendingInput.timer);
  const { actionId, payload } = pendingInput;
  pendingInput = null;
  postAction(actionId, payload);
}

function postAction(actionId, payload) {
  enqueue(() => ({ path: '/api/action', options: jsonBody('POST', { action_id: actionId, ...(payload !== undefined && { payload }) }) }));
}

/* ---------- State ---------- */

function applyState(next) {
  const previous = state;
  state = next;
  if (!state.files.some((file) => file.name === ui.activeFile)) {
    ui.activeFile = state.files.find((file) => file.name === state.active_file)?.name ?? state.files[0]?.name ?? null;
  }
  indexHierarchy();
  if (ui.selectedId && !nodes.has(ui.selectedId)) ui.selectedId = null;

  renderProjects();
  $('#branch-name').textContent = state.branch || 'main';
  if ('dark_mode' in Object(state.state)) showAppearance(String(state.state.dark_mode) === 'true' ? 'dark' : 'light');
  renderFiles();
  if (JSON.stringify(previous?.hierarchy) !== JSON.stringify(state.hierarchy)) renderTree();
  if (previous?.html !== state.html) renderPhone();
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

function renderProjects() {
  const current = state.project_name || 'Pixgram';
  const names = state.projects?.length ? state.projects : [current];
  $('#project').replaceChildren(...names.map((name) => el('option', {
    value: name,
    textContent: name.charAt(0).toUpperCase() + name.slice(1),
    selected: name.toLowerCase() === current.toLowerCase(),
  })));
}

function switchProject(name) {
  if (drafts.size) flushEdits();
  flushInput();
  enqueue(() => ({ path: '/api/project', options: jsonBody('POST', { name }) }), () => {
    ui.activeFile = null;
    collapsed.clear();
  }).then(() => { if (state) renderProjects(); });
}

function indexHierarchy() {
  nodes = new Map();
  const visit = (node, parent, depth) => {
    nodes.set(String(node.id), { node, parent, depth });
    for (const child of node.children ?? []) visit(child, String(node.id), depth + 1);
  };
  for (const root of state.hierarchy) visit(root, null, 0);
}

let diffStatKey;
async function updateDiffStat() {
  const modified = state.files.filter((file) => file.modified);
  const key = JSON.stringify(modified.map((file) => [file.name, file.content]));
  if (key === diffStatKey) return;
  diffStatKey = key;
  const target = $('#diffstat');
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

/* ---------- Files and editor ---------- */

function renderFiles() {
  const focused = document.activeElement?.closest?.('#files button')?.dataset.name;
  $('#files').replaceChildren(...state.files.map((file) => {
    const button = el('button', { type: 'button' }, el('span', { className: 'name', textContent: file.name }));
    button.dataset.name = file.name;
    const swift = icon('i-swift');
    swift.removeAttribute('class');
    button.prepend(swift);
    button.setAttribute('aria-current', file.name === ui.activeFile);
    if (file.modified || drafts.has(file.name)) button.append(el('abbr', { className: 'modified', title: 'Modified', textContent: 'M' }));
    button.onclick = () => openFile(file.name);
    return el('li', {}, button);
  }));
  if (focused) $$('#files button').find((button) => button.dataset.name === focused)?.focus();
}

function openFile(name, line) {
  if (!state?.files.some((file) => file.name === name)) return;
  const changed = ui.activeFile !== name;
  if (changed) flushEdits();
  ui.activeFile = name;
  if (changed) enqueue(() => (ui.activeFile === name ? { path: `/api/state?file=${encodeURIComponent(name)}` } : null));
  setTab('code');
  setCodeTab('swift');
  renderFiles();
  renderEditor();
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
const SOURCE_KEYWORDS = new Set([...SWIFT_KEYWORDS, ...'const export extends from fun function interface new null undefined val when'.split(' ')]);
const SWIFT_TOKENS = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?)|([@#][A-Za-z_]\w*)|(\.[A-Za-z_]\w*)|(\b\d[\d_]*(?:\.\d+)?)|([A-Za-z_]\w*)/g;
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
  const file = state?.files.find((candidate) => candidate.name === ui.activeFile);
  const source = $('#source');
  $('#file-name').textContent = file?.name ?? 'No Swift files';
  source.disabled = !file;
  const content = file ? drafts.get(file.name) ?? file.content : '';
  if (source.value !== content || source.dataset.file !== file?.name) {
    source.value = content;
    source.dataset.file = file?.name ?? '';
    $('#line-mark').hidden = true;
    paintEditor();
  }
  renderStatus();
}

function paintEditor() {
  const { value } = $('#source');
  $('#highlight').innerHTML = `${highlightSwift(value)}\n`;
  $('#gutter').textContent = lineNumbers(value);
}

function renderStatus() {
  const failed = state?.diagnostics.some(isError);
  $('#compile-status').textContent = queued ? 'Compiling…'
    : drafts.size ? 'Edited'
    : failed ? 'Compile failed'
    : isTime(state?.compile_ms) ? `Compiled in ${ms(state.compile_ms)}` : '';
}

$('#source').addEventListener('input', () => {
  drafts.set(ui.activeFile, $('#source').value);
  $('#line-mark').hidden = true;
  paintEditor();
  renderFiles();
  renderStatus();
  clearTimeout(editTimer);
  editTimer = setTimeout(flushEdits, EDIT_DELAY);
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

/* ---------- Compiler output ---------- */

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
  for (const button of $$('#code-tabs [data-target]')) button.hidden = !state.targets?.[button.dataset.value];
  if ($(`#code-tabs [data-value=${ui.codeTab}]`).hidden) setCodeTab('swift');
}

function renderOutput() {
  if (!state || ui.tab !== 'code' || ui.codeTab === 'swift') return;
  const value = state[ui.codeTab] ?? state.targets?.[ui.codeTab] ?? '';
  if (renderedOutput.tab === ui.codeTab && renderedOutput.value === value) return;
  const text = ui.codeTab === 'html' ? formatHTML(value)
    : typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2);
  const paint = { html: highlightHTML, pwa: highlightHTML, ast: highlightJSON }[ui.codeTab] ?? highlightSource;
  $('#output').innerHTML = paint(text);
  $('#output-gutter').textContent = lineNumbers(text);
  if (renderedOutput.tab !== ui.codeTab) $('#code-output').scrollTo(0, 0);
  renderedOutput = { tab: ui.codeTab, value };
}

function parseDiagnostic(entry) {
  if (typeof entry !== 'string') return { file: entry.file, line: entry.line, text: entry.message ?? JSON.stringify(entry), severity: entry.severity };
  const location = entry.match(/([\w+-]+\.swift)(?::(\d+))?/);
  return { file: location?.[1], line: Number(location?.[2]) || undefined, text: entry, severity: /^[^ ]*\s*warning:/i.test(entry) ? 'warning' : 'error' };
}
const isError = (entry) => parseDiagnostic(entry).severity !== 'warning';

function renderDiagnostics() {
  const banner = $('#diagnostics');
  const failed = state.diagnostics.some(isError);
  banner.hidden = !state.diagnostics.length;
  banner.classList.toggle('warning', !failed);
  $('#tab-console').classList.toggle('has-errors', failed);
  banner.replaceChildren(...state.diagnostics.map((entry) => {
    const { file, line, text } = parseDiagnostic(entry);
    const label = typeof entry !== 'string' && file ? `${file}${line ? `:${line}` : ''}: ${text}` : text;
    if (!state.files.some((candidate) => candidate.name === file)) return el('p', { textContent: label });
    return el('button', { type: 'button', textContent: label, onclick: () => openFile(file, line) });
  }));
}

function renderConsole() {
  const panel = $('#panel-console');
  const pinned = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 24;
  const text = (entry) => (typeof entry === 'string' ? entry : entry.message ?? JSON.stringify(entry));
  $('#console').replaceChildren(...(state.console.length
    ? state.console.map((entry) => el('li', { textContent: text(entry), className: /\berror\b/i.test(entry.level ?? text(entry)) ? 'error' : '' }))
    : [el('li', { className: 'note', textContent: 'No output yet. In Test mode, tap a control on the phone to run its action.' })]));
  if (pinned) panel.scrollTop = panel.scrollHeight;
}

function renderStateTable(previous) {
  const show = (value) => (typeof value === 'string' ? value : JSON.stringify(value));
  const entries = Object.entries(state.state ?? {});
  $('#state tbody').replaceChildren(...(entries.length ? entries.map(([key, value]) => {
    const row = el('tr', {}, el('td', { textContent: key }), el('td', { textContent: show(value) }));
    row.classList.toggle('changed', Boolean(previous) && show(previous[key]) !== show(value));
    return row;
  }) : [el('tr', {}, el('td', { className: 'note', colSpan: 2, textContent: 'This project has no @State values.' }))]));
}

function renderTiming() {
  $('#timing').textContent = [['render', state.render_ms], ['compile', state.compile_ms]]
    .filter(([, value]) => isTime(value)).map(([label, value]) => `${label} ${ms(value)}`).join(' · ');
}

/* ---------- View hierarchy ---------- */

const NODE_ICONS = [
  [/^(LazyV|V)(Stack|Grid)$|^List$|^Form$/, 't-vstack'], [/^(LazyH|H)(Stack|Grid)$|^TabView$/, 't-hstack'], [/^ZStack$/, 't-zstack'],
  [/^(Text|Label)$/, 't-text'], [/Image$/, 't-image'], [/^(Button|NavigationLink|Toggle|Link|Menu)$/, 't-button'],
  [/^(Spacer|Divider)$/, 't-spacer'], [/^ScrollView$/, 't-scroll'], [/^(TextField|TextEditor|SecureField)$/, 't-input'],
];
const isCustom = (node) => Boolean(node.custom);
const nodeIcon = (node) => (isCustom(node) ? 't-view' : NODE_ICONS.find(([pattern]) => pattern.test(node.name))?.[1] ?? 't-box');

function visibleRows() {
  const rows = [];
  const visit = (node, depth) => {
    rows.push({ node, depth });
    if (!collapsed.has(String(node.id))) for (const child of node.children ?? []) visit(child, depth + 1);
  };
  for (const root of state?.hierarchy ?? []) visit(root, 0);
  return rows;
}

function renderTree() {
  const tree = $('#tree');
  const focused = document.activeElement?.closest?.('.node')?.dataset.id;
  const rows = visibleRows();
  if (!rows.length) { tree.replaceChildren(el('p', { className: 'empty', textContent: 'No views to show.' })); return; }
  const tabStop = [focused, ui.selectedId].find((id) => id && rows.some(({ node }) => String(node.id) === id)) ?? String(rows[0].node.id);
  tree.replaceChildren(...rows.map(({ node, depth }) => {
    const id = String(node.id);
    const row = el('div', { className: `node${isCustom(node) ? ' custom' : ''}`, tabIndex: id === tabStop ? 0 : -1 },
      el('span', { className: 'twisty' }), icon(nodeIcon(node)), el('span', { textContent: node.name }));
    if (node.detail) row.append(el('span', { className: 'label', textContent: `“${node.detail}”` }));
    row.dataset.id = id;
    row.style.paddingLeft = `${depth * 12}px`;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', depth + 1);
    row.setAttribute('aria-selected', id === ui.selectedId);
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
  ui.selectedId = id;
  for (let parent = nodes.get(id)?.parent; parent; parent = nodes.get(parent)?.parent) collapsed.delete(parent);
  renderTree();
  renderInspect();
  if (inspect && id) setTab('inspect');
  if (id) {
    const row = rowFor(id);
    const tree = $('#tree');
    if (row && (row.offsetTop < tree.scrollTop + tree.offsetTop || row.offsetTop + 24 > tree.scrollTop + tree.offsetTop + tree.clientHeight)) {
      tree.scrollTop = row.offsetTop - tree.offsetTop - tree.clientHeight / 2;
    }
    if (reveal) revealInPhone(elementsFor(id)[0]);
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
  const id = event.target.closest('.node')?.dataset.id;
  setHovered(id ? { id, element: elementsFor(id)[0] } : null);
});
$('#tree').addEventListener('pointerleave', () => setHovered(null));
$('#tree').addEventListener('keydown', (event) => {
  const id = event.target.closest('.node')?.dataset.id;
  if (!id) return;
  const rows = $$('#tree .node');
  const index = rows.indexOf(rowFor(id));
  const { node, parent } = nodes.get(id);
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
  const panel = $('#panel-inspect');
  const entry = nodes.get(ui.selectedId);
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
  if (parent) fields.append(field('Parent', el('button', { type: 'button', className: 'link', textContent: nodes.get(parent).node.name, onclick: () => select(parent) })));
  const element = elementsFor(ui.selectedId)[0];
  const rect = element && localRect(element);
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

/* ---------- Phone ---------- */

const host = $('#app');
const shadow = host.attachShadow({ mode: 'open' });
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

const inspecting = () => ui.mode !== 'test';
const elementsFor = (id) => (id ? $$(`[data-node-id="${CSS.escape(id)}"]`, phoneRoot) : []);
const isField = (node) => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement;
const fieldAction = (field) => (field.dataset.bind ? `bind:${field.dataset.bind}` : field.dataset.action);
const isToggle = (node) => node instanceof HTMLInputElement && ['checkbox', 'radio'].includes(node.type);

function renderPhone() {
  const template = document.createElement('template');
  template.innerHTML = state.html;
  for (const node of $$('*', template.content)) {
    if (node.localName === 'script') { node.remove(); continue; }
    for (const { name } of [...node.attributes]) if (name.startsWith('on')) node.removeAttribute(name);
    if (node.dataset?.action && !node.matches('button, a[href], input, textarea, select')) {
      node.setAttribute('role', 'button');
      node.setAttribute('tabindex', '0');
    }
  }
  morphChildren(phoneRoot, template.content);
}

/** Patches the live DOM in place, keeping scroll position, focus and loaded images across renders. */
function morphChildren(current, next) {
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
    morphNode(match, incoming);
  }
  for (const node of remaining) node.remove();
}

function morphNode(current, next) {
  if (current.nodeType !== Node.ELEMENT_NODE) {
    if (current.data !== next.data) current.data = next.data;
    return;
  }
  for (const { name } of [...current.attributes]) if (!next.hasAttribute(name)) current.removeAttribute(name);
  for (const { name, value } of next.attributes) if (current.getAttribute(name) !== value) current.setAttribute(name, value);
  morphChildren(current, next);
  if (!isField(current)) return;
  const typing = shadow.activeElement === current && (pendingInput || queued > 1);
  if (isToggle(current)) current.checked = next.checked;
  else if (!typing && current.value !== next.value) current.value = next.value;
}

function activate(target) {
  const control = target.closest('[data-action]');
  if (!control || control.matches(':disabled, [aria-disabled=true]') || isField(control)) return;
  if (drafts.size) flushEdits();
  flushInput();
  const source = elementsFor(control.dataset.payloadFrom)[0];
  const field = source && (isField(source) ? source : $('input, textarea, select', source));
  postAction(control.dataset.action, field ? field.value : control.dataset.payload);
}

shadow.addEventListener('click', (event) => {
  if (event.target.closest('a')) event.preventDefault();
  if (!inspecting()) { activate(event.target); return; }
  event.preventDefault();
  const node = event.target.closest('[data-node-id]');
  if (node && nodes.has(node.dataset.nodeId)) select(node.dataset.nodeId, { reveal: false });
});
shadow.addEventListener('mousedown', (event) => { if (inspecting()) event.preventDefault(); });
shadow.addEventListener('submit', (event) => event.preventDefault());
shadow.addEventListener('keydown', (event) => {
  if (inspecting() || !['Enter', ' '].includes(event.key) || event.target.getAttribute('role') !== 'button' || event.target.localName === 'button') return;
  event.preventDefault();
  activate(event.target);
});
shadow.addEventListener('input', (event) => {
  const field = event.target;
  const actionId = fieldAction(field);
  if (!actionId || isToggle(field)) return;
  if (pendingInput && pendingInput.actionId !== actionId) flushInput();
  clearTimeout(pendingInput?.timer);
  pendingInput = { actionId, payload: field.value, timer: setTimeout(flushInput, INPUT_DELAY) };
});
shadow.addEventListener('change', (event) => {
  if (isToggle(event.target) && fieldAction(event.target)) postAction(fieldAction(event.target), String(event.target.checked));
  else flushInput();
});
shadow.addEventListener('pointermove', (event) => {
  if (!inspecting()) return;
  const element = event.target.closest('[data-node-id]');
  setHovered(element ? { id: element.dataset.nodeId, element } : null);
});
host.addEventListener('pointerleave', () => setHovered(null));
shadow.addEventListener('scroll', scheduleOverlay, true);
shadow.addEventListener('load', scheduleOverlay, true);
shadow.addEventListener('transitionend', scheduleOverlay);

/* ---------- Selection overlay ---------- */

function setHovered(next) {
  if (ui.hovered?.id === next?.id && ui.hovered?.element === next?.element) return;
  ui.hovered = next;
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
function localRect(element) {
  const rect = viewRect(element);
  if (!rect) return null;
  const origin = $('#screen').getBoundingClientRect();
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
  const boxes = [];
  const add = (element, id, selected, labelled) => {
    const rect = element?.isConnected && localRect(element);
    if (!rect) return;
    const box = el('div', { className: `box${selected ? ' selected' : ''}${rect.top < 24 ? ' inside' : ''}` });
    for (const side of ['left', 'top', 'width', 'height']) box.style[side] = `${rect[side]}px`;
    if (labelled) box.append(el('span', { textContent: nodes.get(id)?.node.name ?? element.dataset.view ?? '' }));
    boxes.push(box);
  };
  elementsFor(ui.selectedId).forEach((element, index) => add(element, ui.selectedId, true, index === 0));
  if (ui.hovered && ui.hovered.id !== ui.selectedId) add(ui.hovered.element, ui.hovered.id, false, true);
  $('#overlay').replaceChildren(...boxes);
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

/* ---------- Device and zoom ---------- */

function setDevice(id) {
  ui.device = id;
  const device = DEVICES[id];
  $('#phone').dataset.device = id;
  host.style.setProperty('--safe-top', `${device.safeTop}px`);
  host.style.setProperty('--safe-bottom', `${device.safeBottom}px`);
  $$('[data-device-select]').forEach((select) => { select.value = id; });
  $('#device-size').textContent = `${device.width} × ${device.height} pt`;
  if (ui.fit) fitZoom(); else setZoom(ui.zoom);
  if (state) renderInspect();
}

function setAppearance(value) {
  showAppearance(value);
  if (state && 'dark_mode' in Object(state.state)) postAction(`set:dark_mode=${value === 'dark'}`);
}

function showAppearance(value) {
  ui.appearance = value;
  $('#screen').dataset.appearance = value;
  host.dataset.appearance = value;
  host.style.colorScheme = value;
  $$('[data-appearance-switch]').forEach((group) => markChoice(group, value));
}

function setZoom(value) {
  ui.zoom = Math.min(2, Math.max(0.25, value));
  const device = DEVICES[ui.device];
  $('#phone').style.transform = `scale(${ui.zoom})`;
  $('#slot').style.width = `${device.frameWidth * ui.zoom}px`;
  $('#slot').style.height = `${device.frameHeight * ui.zoom}px`;
  $('#zoom-value').textContent = `${Math.round(ui.zoom * 100)}%`;
  scheduleOverlay();
}

function fitZoom() {
  const canvas = $('#canvas');
  const device = DEVICES[ui.device];
  const chrome = $('.device-bar').offsetHeight + $('#timing').offsetHeight + 24;
  const width = canvas.offsetWidth - 48;
  const height = canvas.offsetHeight - 38 - chrome;
  ui.fit = true;
  setZoom(Math.min(1, width / device.frameWidth, height / device.frameHeight));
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

/* ---------- Tabs and modes ---------- */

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
  for (const name of ['code', 'inspect', 'console', 'device']) $(`#panel-${name}`).hidden = name !== tab;
  if (tab === 'console') $('#panel-console').scrollTop = $('#panel-console').scrollHeight;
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
  host.toggleAttribute('data-inspecting', inspecting());
  setHovered(null);
  if (mode === 'test' && state) select(null);
}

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
  host.toggleAttribute('data-outline', ui.outline);
};

/* ---------- Toolbar actions ---------- */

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
  if (drafts.size) flushEdits();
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
  clearTimeout(editTimer);
  clearTimeout(pendingInput?.timer);
  pendingInput = null;
  enqueue(() => ({ path: '/api/reset', options: { method: 'POST' } }), () => drafts.clear());
}

$('#project').onchange = (event) => switchProject(event.target.value);
$('#run').onclick = run;
$('#export').onclick = openPatch;
$('#retry').onclick = () => (drafts.size ? flushEdits() : loadState());
$('#reset').onclick = () => {
  const changed = new Set([...drafts.keys(), ...(state?.files ?? []).filter((file) => file.modified).map((file) => file.name)]);
  if (!changed.size) { reset(); return; }
  $('#reset-message').textContent = `This discards your edits to ${changed.size === 1 ? [...changed][0] : `${changed.size} files`} and restores the app’s starting state.`;
  $('#reset-dialog').showModal();
};
$('#confirm-reset').onclick = () => { $('#reset-dialog').close(); reset(); };
$$('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => {
  if (event.target === dialog || event.target.closest('[data-close]')) dialog.close();
}));

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    run();
  }
  if (event.key === 'Escape' && ui.selectedId && !$('dialog[open]') && event.target.id !== 'source') select(null);
});

setTab('code');
setCodeTab('swift');
setAppearance('light');
setMode('test');
setDevice('pro');
loadState();
