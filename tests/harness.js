'use strict';
// Test harness for Quantum Field. Plain Node, built-ins only (no npm install).
//
// The game is one file, index.html, with one inline <script>. To test it without changing how it ships,
// we read that script out of the HTML and run it in a node:vm context with a small fake DOM:
// - the page's own markup is parsed into lightweight elements, so querySelector('#pauseBtn') etc. work,
// - canvas contexts accept every drawing call and do nothing,
// - Math.random is seeded, timers and requestAnimationFrame are manual, performance.now() is a fake clock,
// - localStorage, AudioContext and location can be configured per test.
//
// Top-level `const`/`let`/function declarations of a vm script live in the context's global scope, so later
// `game.eval('expr')` calls can read and change them (`game.eval('BPM')`, `game.eval('scene = "trap"')`).

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'index.html');

function readHtml() { return fs.readFileSync(HTML_PATH, 'utf8'); }

// The inline game script, plus the line it starts on in index.html (so stack traces point at the right line).
function extractScript(html = readHtml()) {
  const re = /<script>([\s\S]*?)<\/script>/g;
  const found = [];
  let m;
  while ((m = re.exec(html))) found.push(m);
  if (found.length !== 1) throw new Error(`expected exactly one inline <script>, found ${found.length}`);
  const start = found[0].index + '<script>'.length;
  const line = html.slice(0, start).split('\n').length - 1;   // 0-based line of the script's first character
  return { code: found[0][1], lineOffset: line, start };
}

// ---------------------------------------------------------------- source extraction by bracket matching
// Skip over a string, template literal, comment or regex starting at i; returns the index after it, or i.
function skipNonCode(src, i) {
  const c = src[i], d = src[i + 1];
  if (c === '/' && d === '/') { const e = src.indexOf('\n', i); return e < 0 ? src.length : e; }
  if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); return e < 0 ? src.length : e + 2; }
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < src.length; j++) { if (src[j] === '\\') j++; else if (src[j] === c) return j + 1; }
    return src.length;
  }
  if (c === '`') {
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === '\\') j++;
      else if (src[j] === '`') return j + 1;
      else if (src[j] === '$' && src[j + 1] === '{') j = matchBrace(src, j + 1) - 1;
    }
    return src.length;
  }
  return i;
}
// Given src[open] === '{' (or '(' / '['), return the index just after the matching closer.
function matchBrace(src, open) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const stack = [pairs[src[open]]];
  for (let i = open + 1; i < src.length; i++) {
    const j = skipNonCode(src, i);
    if (j !== i) { i = j - 1; continue; }
    const c = src[i];
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i + 1; }
  }
  throw new Error('unbalanced brackets');
}
// Source text of a top-level `function name(...) {...}` declaration in the game script.
function extractFunction(name, code = extractScript().code) {
  const m = new RegExp(`(^|\\n)(async\\s+)?function\\s+${name}\\s*\\(`).exec(code);
  if (!m) throw new Error(`function ${name} not found`);
  const start = m.index + m[1].length;
  const bodyOpen = code.indexOf('{', matchBrace(code, code.indexOf('(', start)));
  return code.slice(start, matchBrace(code, bodyOpen));
}
// Evaluate a few extracted declarations on their own, in a fresh context, and return them by name.
function loadFunctions(names, extraGlobals = {}) {
  const code = extractScript().code;
  const src = names.map(n => extractFunction(n, code)).join('\n') + `\n({ ${names.join(', ')} })`;
  return vm.runInContext(src, vm.createContext({ ...extraGlobals }));
}

// ---------------------------------------------------------------- seeded random
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- a tiny DOM, built from the page's own markup
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…' }[e.toLowerCase()] ?? all;
  });
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type; this.defaultPrevented = false; this.propagationStopped = false;
    Object.assign(this, init);
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
}

class FakeNode {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
}
class FakeText extends FakeNode {
  constructor(doc, text) { super(doc); this.nodeType = 3; this.data = text; }
  get textContent() { return this.data; }
}

class FakeElement extends FakeNode {
  constructor(doc, tag, attrs = {}) {
    super(doc);
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    this.attributes = { ...attrs };
    this.listeners = {};
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
    if (attrs.style) for (const decl of attrs.style.split(';')) {
      const i = decl.indexOf(':'); if (i > 0) this.style[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
    this.classList = {
      _s: new Set((attrs.class || '').split(/\s+/).filter(Boolean)),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      contains(c) { return this._s.has(c); },
      toggle(c, force) { const on = force === undefined ? !this._s.has(c) : !!force; if (on) this._s.add(c); else this._s.delete(c); return on; },
      get length() { return this._s.size; },
      toString() { return [...this._s].join(' '); },
    };
    this.dataset = {};
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    this.disabled = 'disabled' in attrs;
    this.hidden = 'hidden' in attrs;
    if (this.localName === 'input' || this.localName === 'textarea') {
      this._value = attrs.value ?? '';
      this.min = attrs.min ?? ''; this.max = attrs.max ?? ''; this.step = attrs.step ?? '';
    }
    if (this.localName === 'canvas') { this.width = 300; this.height = 150; }
    this.onclick = null;
  }
  get id() { return this.attributes.id || ''; }
  set id(v) { this.attributes.id = v; }
  get className() { return this.classList.toString(); }
  getAttribute(n) {
    if (n === 'class') return this.classList.toString() || null;
    return n in this.attributes ? this.attributes[n] : null;
  }
  setAttribute(n, v) { v = String(v); if (n === 'class') this.classList._s = new Set(v.split(/\s+/).filter(Boolean)); this.attributes[n] = v; }
  removeAttribute(n) { delete this.attributes[n]; }
  hasAttribute(n) { return n in this.attributes; }
  get children() { return this.childNodes.filter(c => c.nodeType === 1); }
  appendChild(c) { c.parentNode = this; this.childNodes.push(c); return c; }
  get textContent() { return super.textContent; }
  set textContent(v) { this.childNodes = [new FakeText(this.ownerDocument, String(v))]; }
  get innerHTML() { return this._innerHTML ?? this.textContent; }
  set innerHTML(v) { this._innerHTML = String(v); this.childNodes = [new FakeText(this.ownerDocument, decodeEntities(String(v).replace(/<[^>]*>/g, '')))]; }
  get value() {
    if (this.localName === 'select') {
      if (this._value !== undefined) return this._value;
      const opts = this.querySelectorAll('option');
      const sel = opts.find(o => 'selected' in o.attributes) || opts[0];
      return sel ? sel.value : '';
    }
    if (this.localName === 'option') return this.attributes.value ?? this.textContent;
    return this._value;
  }
  set value(v) { this._value = String(v); }
  get options() { return this.querySelectorAll('option'); }
  addEventListener(t, f, opts) { (this.listeners[t] ||= []).push({ f, once: !!(opts && opts.once) }); }
  removeEventListener(t, f) { if (this.listeners[t]) this.listeners[t] = this.listeners[t].filter(l => l.f !== f); }
  // Dispatch to this element and bubble up through its ancestors, then the document and the window.
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    let node = this;
    while (node && !ev.propagationStopped) {
      ev.currentTarget = node;
      const h = node['on' + ev.type];
      if (typeof h === 'function') h.call(node, ev);
      for (const l of [...(node.listeners[ev.type] || [])]) { l.f.call(node, ev); if (l.once) node.removeEventListener(ev.type, l.f); }
      node = node.parentNode;
    }
    if (!ev.propagationStopped) this.ownerDocument._dispatchFromDocument(ev);
    return !ev.defaultPrevented;
  }
  click() { if (this.disabled) return; this.dispatchEvent(new FakeEvent('click', { detail: 0, bubbles: true })); }
  focus() { this.ownerDocument._focus(this); }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument._focus(this.ownerDocument.body); }
  select() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  matches(sel) { return matches(this, sel); }
  getBoundingClientRect() {
    const w = this.ownerDocument.defaultView;
    if (this.id === 'bar') return { top: w.innerHeight - 56, bottom: w.innerHeight - 14, left: 12, right: w.innerWidth - 12, width: w.innerWidth - 24, height: 42 };
    if (this.id === 'hint') return { top: 14, bottom: 46, left: 100, right: w.innerWidth - 100, width: w.innerWidth - 200, height: 32 };
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = n => { for (const c of n.children) { if (sel.split(',').some(s => matches(c, s.trim()))) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  getContext(type) {
    if (this.localName !== 'canvas' || type !== '2d') return null;
    return this._ctx || (this._ctx = makeContext2D(this));
  }
}

// Selector support: descendant combinators of compound selectors made of tag, #id, .class and [attr] / [attr=value].
function matchCompound(el, c) {
  const m = /^([a-zA-Z*][\w-]*)?((?:#[\w-]+|\.[\w-]+|\[[^\]]+\])*)$/.exec(c);
  if (!m) throw new Error('unsupported selector: ' + c);
  if (m[1] && m[1] !== '*' && el.localName !== m[1].toLowerCase()) return false;
  for (const part of m[2].match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) || []) {
    if (part[0] === '#') { if (el.id !== part.slice(1)) return false; }
    else if (part[0] === '.') { if (!el.classList.contains(part.slice(1))) return false; }
    else {
      const [, name, val] = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(part);
      if (!(name in el.attributes)) return false;
      if (val !== undefined && el.attributes[name] !== val) return false;
    }
  }
  return true;
}
function matches(el, sel) {
  const parts = sel.trim().split(/\s+/);
  if (!matchCompound(el, parts[parts.length - 1])) return false;
  let i = parts.length - 2;
  for (let n = el.parentNode; i >= 0 && n && n.nodeType === 1; n = n.parentNode) if (matchCompound(n, parts[i])) i--;
  return i < 0;
}

// A 2D context that accepts every call. Image data and gradients are real enough for the game's code.
function makeContext2D(canvas) {
  const imageData = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  const base = {
    canvas,
    createImageData: (w, h) => imageData(w, h),
    getImageData: (x, y, w, h) => imageData(w, h),
    putImageData() {},
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    measureText: t => ({ width: String(t).length * 6 }),
    roundRect() {},
    calls: 0,
  };
  return new Proxy(base, {
    get(t, p) { if (p in t) return t[p]; return function () { t.calls++; }; },
    set(t, p, v) { t[p] = v; return true; },
  });
}

class FakeDocument {
  constructor(win, html) {
    this.defaultView = win;
    this.nodeType = 9;
    this.listeners = {};
    this.documentElement = new FakeElement(this, 'html', { lang: 'en' });
    this.head = this.documentElement.appendChild(new FakeElement(this, 'head'));
    this.body = this.documentElement.appendChild(new FakeElement(this, 'body'));
    this.activeElement = this.body;
    this.title = '';
    parseInto(this, this.body, bodyMarkup(html));
  }
  getElementById(id) { return this.querySelector('#' + id); }
  querySelector(sel) { return this.documentElement.querySelector(sel); }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
  createElement(tag) { return new FakeElement(this, tag); }
  createTextNode(t) { return new FakeText(this, t); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push({ f }); }
  removeEventListener(t, f) { if (this.listeners[t]) this.listeners[t] = this.listeners[t].filter(l => l.f !== f); }
  _dispatchFromDocument(ev) {
    for (const l of [...(this.listeners[ev.type] || [])]) { ev.currentTarget = this; l.f.call(this, ev); if (ev.propagationStopped) return; }
    this.defaultView._dispatchWindow(ev);
  }
  _focus(el) {
    const prev = this.activeElement;
    if (prev === el) return;
    this.activeElement = el;
    if (prev && prev !== this.body) prev.dispatchEvent(new FakeEvent('blur', { target: prev }));
    if (el && el !== this.body) el.dispatchEvent(new FakeEvent('focus', { target: el }));
  }
}
function bodyMarkup(html) {
  const b = html.indexOf('<body>'), e = html.lastIndexOf('</body>');
  return html.slice(b + '<body>'.length, e).replace(/<script>[\s\S]*?<\/script>/g, '');
}
// Parse markup into the fake DOM. Returns a list of problems (unclosed or stray tags) for the HTML checks.
function parseInto(doc, root, markup) {
  const problems = [];
  const tok = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>|([^<]+)/g;
  const stack = [root];
  let m;
  while ((m = tok.exec(markup))) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.appendChild(new FakeText(doc, decodeEntities(m[5]))); continue; }
    if (!m[2]) continue;                                    // comment
    const tag = m[2].toLowerCase();
    if (m[1]) {                                             // closing tag
      let i = stack.length - 1;
      while (i > 0 && stack[i].localName !== tag) i--;
      if (i === 0) { problems.push(`stray </${tag}>`); continue; }
      for (let j = stack.length - 1; j > i; j--) problems.push(`<${stack[j].localName}> not closed before </${tag}>`);
      stack.length = i;
      continue;
    }
    const attrs = {};
    const are = /([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
    let a;
    while ((a = are.exec(m[3]))) attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    const el = top.appendChild(new FakeElement(doc, tag, attrs));
    if (!VOID.has(tag) && !m[4]) stack.push(el);
  }
  for (let j = stack.length - 1; j > 0; j--) problems.push(`<${stack[j].localName}> never closed`);
  return problems;
}

// ---------------------------------------------------------------- Web Audio stand-in
// Records what gets created, and is as strict as browsers about bad values: a NaN anywhere throws, and so
// does an exponential ramp to 0, so audio bugs show up as test failures.
function makeAudioContextClass(log) {
  const check = (v, what) => { if (!Number.isFinite(v)) throw new TypeError(`${what}: non-finite value ${v}`); };
  const param = (v = 0) => ({
    _v: v,
    get value() { return this._v; }, set value(x) { check(x, 'AudioParam.value'); this._v = x; },
    setValueAtTime(x, t) { check(x, 'setValueAtTime'); check(t, 'setValueAtTime time'); this._v = x; return this; },
    linearRampToValueAtTime(x, t) { check(x, 'linearRamp'); check(t, 'linearRamp time'); return this; },
    exponentialRampToValueAtTime(x, t) {
      check(x, 'exponentialRamp'); check(t, 'exponentialRamp time');
      if (x === 0) throw new RangeError('exponentialRampToValueAtTime: value must not be 0');
      return this;
    },
    setTargetAtTime() { return this; }, cancelScheduledValues() { return this; },
  });
  const node = (kind, params = []) => {
    const n = { kind, connect(d) { return d; }, disconnect() {}, start(t) { if (t !== undefined) check(t, kind + '.start'); }, stop(t) { if (t !== undefined) check(t, kind + '.stop'); } };
    for (const p of params) n[p] = param(p === 'gain' ? 1 : 0);
    log.nodes++;
    return n;
  };
  return class FakeAudioContext {
    constructor() { log.contexts++; this.state = 'running'; this.currentTime = 0; this.sampleRate = 44100; this.destination = node('destination'); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    createGain() { return node('gain', ['gain']); }
    createOscillator() { const o = node('osc', ['frequency', 'detune']); o.type = 'sine'; return o; }
    createBiquadFilter() { const f = node('biquad', ['frequency', 'Q', 'gain']); f.type = 'lowpass'; return f; }
    createDynamicsCompressor() { return node('comp', ['threshold', 'knee', 'ratio', 'attack', 'release']); }
    createDelay() { return node('delay', ['delayTime']); }
    createStereoPanner() { return node('panner', ['pan']); }
    createBufferSource() { return node('bufsrc', ['playbackRate']); }
    createAnalyser() { const a = node('analyser'); a.fftSize = 2048; a.getFloatTimeDomainData = buf => buf.fill(0); return a; }
    createMediaStreamSource() { return node('mic'); }
    createBuffer(ch, len, rate) { check(len, 'createBuffer length'); const d = new Float32Array(len); return { length: len, sampleRate: rate, getChannelData: () => d }; }
  };
}

// ---------------------------------------------------------------- storage
function makeStorage(mode, initial = {}) {
  const map = new Map(Object.entries(initial));
  const fail = name => { const e = new Error(`${name} failed`); e.name = mode === 'quota' ? 'QuotaExceededError' : 'SecurityError'; throw e; };
  return {
    _map: map,
    getItem(k) { if (mode === 'throw') fail('getItem'); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { if (mode === 'throw' || mode === 'quota') fail('setItem'); map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    get length() { return map.size; },
  };
}

// ---------------------------------------------------------------- load the game
const FAST_GLOBALS = ['Math', 'Number', 'Array', 'Object', 'JSON', 'String', 'Float64Array', 'Float32Array',
  'Uint8Array', 'Uint32Array', 'Uint8ClampedArray', 'Int32Array'];
// opts: width, height, seed, storage ('ok' | 'throw' | 'quota' | 'deny'), storageData, hash, protocol, hostname,
//       audio (true: provide a fake AudioContext), shareBase, html (to test a modified page).
function loadGame(opts = {}) {
  const width = opts.width ?? 1280, height = opts.height ?? 800;
  const html = opts.html ?? readHtml();
  const { code, lineOffset } = extractScript(html);
  const consoleLog = [];
  const audioLog = { contexts: 0, nodes: 0 };
  const clock = { t: 1000 };
  const timers = [];
  let timerId = 0;
  const rafQueue = [];

  const win = {};
  const storage = makeStorage(opts.storage, opts.storageData);
  const winListeners = {};
  Object.assign(win, {
    innerWidth: width, innerHeight: height, devicePixelRatio: opts.dpr ?? 1,
    location: {
      protocol: opts.protocol ?? 'file:', hostname: opts.hostname ?? '', hash: opts.hash ?? '',
      get href() { return `${this.protocol}//${this.hostname}/index.html${this.hash}`; },
    },
    navigator: { clipboard: { writeText: () => Promise.resolve() }, userAgent: 'node-test' },
    performance: { now: () => clock.t },
    requestAnimationFrame: f => { rafQueue.push(f); return rafQueue.length; },
    cancelAnimationFrame() {},
    setTimeout: (f, ms = 0) => { const id = ++timerId; timers.push({ id, f, at: clock.t + ms }); return id; },
    clearTimeout: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    setInterval: () => 0, clearInterval() {},
    btoa, atob, URL, URLSearchParams, TextEncoder, TextDecoder, Promise,
    matchMedia: q => ({ matches: !!(opts.media && opts.media[q]), media: q, addEventListener() {}, removeEventListener() {}, addListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    Path2D: class Path2D { moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} },
    Event: FakeEvent, KeyboardEvent: FakeEvent, PointerEvent: FakeEvent,
    console: {
      log: (...a) => consoleLog.push(['log', a.join(' ')]),
      info: (...a) => consoleLog.push(['info', a.join(' ')]),
      warn: (...a) => consoleLog.push(['warn', a.join(' ')]),
      error: (...a) => consoleLog.push(['error', a.join(' ')]),
      debug() {},
    },
    addEventListener: (t, f) => { (winListeners[t] ||= []).push(f); },
    removeEventListener: (t, f) => { if (winListeners[t]) winListeners[t] = winListeners[t].filter(x => x !== f); },
    _dispatchWindow: ev => { for (const f of [...(winListeners[ev.type] || [])]) f.call(win, ev); },
  });
  if (opts.audio) win.AudioContext = makeAudioContextClass(audioLog);
  if (opts.shareBase) win.QF_SHARE_BASE = opts.shareBase;
  if (opts.storage === 'deny') Object.defineProperty(win, 'localStorage', { get() { const e = new Error('denied'); e.name = 'SecurityError'; throw e; } });
  else win.localStorage = storage;
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  win.document = new FakeDocument(win, html);
  // seeded randomness inside the game's realm
  const rand = mulberry32(opts.seed ?? 12345);
  vm.runInContext('Math.random = __rand; delete globalThis.__rand;', Object.assign(ctx, { __rand: rand }));
  // Speed: in a vm context every lookup of a global *property* (Math, Float64Array, ...) goes through the
  // contextified global's interceptors, which made Math.exp in a 32k-cell loop ~20x slower than in a browser.
  // Top-level `const`s from an earlier script are ordinary script-scope bindings, so the game finds these first.
  vm.runInContext(FAST_GLOBALS.map(n => `const ${n} = globalThis.${n};`).join('\n'), ctx);

  const script = new vm.Script(code, { filename: HTML_PATH, lineOffset });
  script.runInContext(ctx);

  const game = {
    ctx, window: win, document: win.document, console: consoleLog, audio: audioLog, clock, timers, storage,
    eval: src => vm.runInContext(src, ctx),
    get: name => vm.runInContext(name, ctx),
    $: sel => win.document.querySelector(sel),
    // Run the main loop for `n` frames of `ms` each (the game clamps one frame to 50 ms of real time).
    frames(n = 1, ms = 1000 / 60) {
      for (let i = 0; i < n; i++) {
        clock.t += ms;
        const f = rafQueue.shift();
        if (!f) throw new Error('no animation frame was requested');
        f(clock.t);
      }
    },
    flushTimers(untilMs = Infinity) {
      const until = clock.t + untilMs;
      timers.sort((a, b) => a.at - b.at);
      while (timers.length && timers[0].at <= until) { const t = timers.shift(); t.f(); }
    },
    key(key, extra = {}) {
      const target = extra.target || win.document.activeElement || win.document.body;
      const ev = new FakeEvent('keydown', { key, bubbles: true, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra, target });
      target.dispatchEvent(ev);
      return ev;
    },
    click(sel) { const el = typeof sel === 'string' ? win.document.querySelector(sel) : sel; if (!el) throw new Error('no element ' + sel); el.click(); return el; },
    // Pointer gesture on the canvas at physical coordinates (x, y), optionally dragged to (x2, y2).
    pointer(type, x, y, extra = {}) {
      const [X, Y] = vm.runInContext(`toScreen(${x}, ${y})`, ctx);
      const cv = win.document.querySelector('#c');
      cv.dispatchEvent(new FakeEvent(type, { clientX: X, clientY: Y, pointerId: 1, pointerType: 'mouse', button: 0, ...extra }));
    },
    errors() { return consoleLog.filter(([lvl]) => lvl === 'error' || lvl === 'warn'); },
  };
  return game;
}

// ---------------------------------------------------------------- numeric helpers for tests
function seededComplex(n, seed) {
  const r = mulberry32(seed);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { re[i] = r() * 2 - 1; im[i] = r() * 2 - 1; }
  return { re, im };
}
function naiveDFT(re, im, inverse) {
  const n = re.length, sg = inverse ? 1 : -1, oR = new Float64Array(n), oI = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sr = 0, si = 0;
    for (let j = 0; j < n; j++) {
      const a = sg * 2 * Math.PI * ((j * k) % n) / n, c = Math.cos(a), s = Math.sin(a);
      sr += re[j] * c - im[j] * s; si += re[j] * s + im[j] * c;
    }
    oR[k] = sr; oI[k] = si;
  }
  return { re: oR, im: oI };
}
function maxAbsDiff(a, b) { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; }
function sumSq(re, im) { let s = 0; for (let i = 0; i < re.length; i++) s += re[i] * re[i] + im[i] * im[i]; return s; }

module.exports = {
  ROOT, HTML_PATH, readHtml, extractScript, extractFunction, loadFunctions, matchBrace,
  loadGame, mulberry32, seededComplex, naiveDFT, maxAbsDiff, sumSq, parseInto, bodyMarkup, FakeDocument, FakeEvent,
};
