// ==UserScript==
// @name         Flow Unlocker — Google Flow & Labs
// @namespace    https://github.com/maxdavinci2022/google-flow-fix
// @version      8.0.1
// @description  Обход региональных ограничений Google Flow и Labs (форк google-flow-fix, v8)
// @author       maxdavinci2022, based on senkatto
// @license      MIT
// @match        *://flow.google.com/*
// @match        *://flow.google/*
// @match        *://labs.google/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_info
// @homepageURL  https://github.com/maxdavinci2022/google-flow-fix
// @supportURL   https://github.com/maxdavinci2022/google-flow-fix/issues
// @updateURL    https://raw.githubusercontent.com/maxdavinci2022/google-flow-fix/main/flow-unlocker.user.js
// @downloadURL  https://raw.githubusercontent.com/maxdavinci2022/google-flow-fix/main/flow-unlocker.user.js
// ==/UserScript==

(() => {
  'use strict';

  const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const scriptVersion =
    (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ||
    '8.0.1';
  const VERSION = String(scriptVersion);
  const TAG = `[Flow Unlocker v${VERSION}]`;

  const INSTALL_FLAG = '__flowUnlockerV8';
  let installed = false;
  try { installed = Boolean(win[INSTALL_FLAG]); } catch (_) {}
  if (installed) return;

  try {
    Object.defineProperty(win, INSTALL_FLAG, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  } catch (_) {}

  const IS_TOP = (() => {
    try { return win.top === win; } catch (_) { return false; }
  })();

  // Отладка: localStorage.setItem('flowUnlocker.debug', '1') и перезагрузить страницу.
  const DEBUG = (() => {
    try { return win.localStorage.getItem('flowUnlocker.debug') === '1'; } catch (_) { return false; }
  })();

  const consoleRef = win.console;
  const emit = (level, ...args) => {
    try {
      const fn = consoleRef && consoleRef[level];
      if (typeof fn === 'function') fn.call(consoleRef, TAG, ...args);
    } catch (_) {}
  };
  const debug = (...args) => { if (DEBUG) emit('debug', ...args); };
  const info = (...args) => emit('info', ...args);
  const warn = (...args) => emit('warn', ...args);

  const state = {
    rpcPatches: 0,
    deepPatches: 0,
    wizPatches: 0,
    redirects: 0,
    fetchStreamPatches: 0,
    streamFrames: 0,
    shapePatches: 0,
    signOutBlocks: 0,
  };

  // Переключатели для живого сравнения версий:
  //   localStorage.setItem('flowUnlocker.fetchStream', '0'|'1')
  //   localStorage.setItem('flowUnlocker.schemaFirst', '0'|'1')
  //   localStorage.setItem('flowUnlocker.diagnostics', '0'|'1')
  //   localStorage.setItem('flowUnlocker.shapeFallback', '0'|'1')
  //   localStorage.setItem('flowUnlocker.signOutBlock', '0'|'1')
  // Либо в консоли: __flowUnlocker.setFlag('fetchStream', true).
  const FEATURE_DEFAULTS = {
    fetchStream: true,
    schemaFirst: true,
    diagnostics: true,
    shapeFallback: false,
    signOutBlock: false,
  };

  function readBoolFlag(name, fallback) {
    try {
      const raw = win.localStorage.getItem('flowUnlocker.' + name);
      if (raw === '1' || raw === 'true') return true;
      if (raw === '0' || raw === 'false') return false;
    } catch (_) {}
    return fallback;
  }

  const flags = {};
  for (const name of Object.keys(FEATURE_DEFAULTS)) {
    flags[name] = readBoolFlag(name, FEATURE_DEFAULTS[name]);
  }

  function setFlag(name, value) {
    if (!Object.prototype.hasOwnProperty.call(FEATURE_DEFAULTS, name)) return false;
    flags[name] = Boolean(value);
    try {
      win.localStorage.setItem('flowUnlocker.' + name, flags[name] ? '1' : '0');
    } catch (_) {}
    return true;
  }

  const diagnostics = new Map();
  const MAX_DIAGNOSTIC_RPCS = 200;

  function noteEnvelope(rpc, payload) {
    if (!flags.diagnostics || typeof rpc !== 'string') return;
    let info = diagnostics.get(rpc);
    if (!info) {
      if (diagnostics.size >= MAX_DIAGNOSTIC_RPCS) return;
      info = {
        rpc,
        count: 0,
        jsonTypes: {},
        arrayLengths: {},
        boolIndices: {},
        objectKeys: {},
      };
      diagnostics.set(rpc, info);
    }
    info.count++;
    const kind = Array.isArray(payload) ? 'array' : typeof payload;
    info.jsonTypes[kind] = (info.jsonTypes[kind] || 0) + 1;
    if (Array.isArray(payload)) {
      const lengthKey = String(payload.length);
      info.arrayLengths[lengthKey] = (info.arrayLengths[lengthKey] || 0) + 1;
      for (let i = 0; i < payload.length; i++) {
        if (typeof payload[i] === 'boolean') {
          info.boolIndices[i] = (info.boolIndices[i] || 0) + 1;
        }
      }
    } else if (payload && typeof payload === 'object') {
      for (const key of Object.keys(payload)) {
        if (key.length > 80) continue;
        info.objectKeys[key] = (info.objectKeys[key] || 0) + 1;
      }
    }
  }

  function diagnosticsSnapshot() {
    return Array.from(diagnostics.values())
      .map((info) => ({
        rpc: info.rpc,
        count: info.count,
        jsonTypes: Object.assign({}, info.jsonTypes),
        arrayLengths: Object.assign({}, info.arrayLengths),
        boolIndices: Object.assign({}, info.boolIndices),
        objectKeys: Object.assign({}, info.objectKeys),
      }))
      .sort((a, b) => b.count - a.count);
  }

  const NativeURL = win.URL || (typeof URL !== 'undefined' ? URL : null);
  const nativeJSON = win.JSON || (typeof JSON !== 'undefined' ? JSON : null);
  const nativeParse = nativeJSON && typeof nativeJSON.parse === 'function'
    ? nativeJSON.parse
    : null;
  const nativeStringify = nativeJSON && typeof nativeJSON.stringify === 'function'
    ? nativeJSON.stringify
    : null;

  function tryParseJson(text) {
    if (typeof text !== 'string' || !nativeParse) return { ok: false, value: undefined };
    try {
      return { ok: true, value: nativeParse.call(nativeJSON, text) };
    } catch (_) {
      return { ok: false, value: undefined };
    }
  }

  const BLOCKED_ROUTE_RE = /(?:^|\/)(?:unsupported-country|unavailable)(?:\/|$)/i;
  const BLOCKED_RAW_RE = /unsupported-country|unavailable/i;

  function hasBlockedRoute(pathname, hash) {
    if (BLOCKED_ROUTE_RE.test(String(pathname || ''))) return true;
    if (hash) {
      const hashPath = String(hash).replace(/^#!?/, '').split('?')[0];
      if (BLOCKED_ROUTE_RE.test(hashPath)) return true;
    }
    return false;
  }

  function isBlockedUrl(value) {
    if (value === null || value === undefined) return false;
    const raw = String(value);
    try {
      if (NativeURL) {
        const parsed = new NativeURL(raw, win.location.href);
        return hasBlockedRoute(parsed.pathname, parsed.hash);
      }
    } catch (_) {}
    return BLOCKED_RAW_RE.test(raw);
  }

  function isBatchecuteUrl(value) {
    if (!value) return false;
    try {
      if (NativeURL) {
        const parsed = new NativeURL(String(value), win.location.href);
        return /(?:^|\/)batchexecute\/?$/i.test(parsed.pathname);
      }
    } catch (_) {}
    return /\/batchexecute(?:\?|$)/i.test(String(value));
  }

  function currentRoute() {
    try { return win.location.pathname + win.location.hash; } catch (_) { return '?'; }
  }

  // ---------------------------------------------------------------- redirects

  const RECOVER_COUNT_KEY = 'flowUnlocker.recover.count';
  const RECOVER_FIRST_KEY = 'flowUnlocker.recover.first';
  const RECOVER_WINDOW_MS = 10000;
  const MAX_RECOVER_ATTEMPTS = 2;

  function reserveRecovery() {
    const now = Date.now();
    let attempts = 0;
    let firstAt = 0;
    try {
      attempts = Number(win.sessionStorage.getItem(RECOVER_COUNT_KEY)) || 0;
      firstAt = Number(win.sessionStorage.getItem(RECOVER_FIRST_KEY)) || 0;
      if (!firstAt || now - firstAt > RECOVER_WINDOW_MS) {
        attempts = 0;
        firstAt = now;
      }
      if (attempts >= MAX_RECOVER_ATTEMPTS) return false;
      win.sessionStorage.setItem(RECOVER_COUNT_KEY, String(attempts + 1));
      win.sessionStorage.setItem(RECOVER_FIRST_KEY, String(firstAt));
      return true;
    } catch (_) {
      // Без sessionStorage разрешаем редирект, чтобы не сломать основной сценарий.
      return true;
    }
  }

  function recoverFromBlocked(source) {
    if (!isBlockedUrl(win.location.href)) return false;
    if (!reserveRecovery()) {
      warn('blocked route persists; recovery suppressed to avoid a redirect loop', currentRoute());
      return false;
    }
    state.redirects++;
    warn(`blocked route (${source}); redirecting to /`, currentRoute());
    try {
      win.location.replace('/');
      return true;
    } catch (error) {
      debug('location.replace failed', error);
      return false;
    }
  }

  // ------------------------------------------------------------ history guard

  function markWrapped(fn) {
    try {
      Object.defineProperty(fn, '__flowUnlockerWrapped', {
        value: true,
        configurable: true,
      });
    } catch (_) {}
    return fn;
  }

  function replaceMethod(object, key, wrapper) {
    if (!object) return false;
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (descriptor && descriptor.configurable === false && descriptor.writable === false) {
      return false;
    }
    try {
      if (descriptor && 'value' in descriptor) {
        Object.defineProperty(object, key, Object.assign({}, descriptor, { value: wrapper }));
      } else {
        object[key] = wrapper;
      }
      return true;
    } catch (_) {
      try { object[key] = wrapper; return true; } catch (_) { return false; }
    }
  }

  function installHistoryGuard() {
    const history = win.history;
    if (!history) return;

    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      if (typeof original !== 'function' || original.__flowUnlockerWrapped) continue;

      const wrapper = markWrapped(function () {
        const url = arguments[2];
        if (isBlockedUrl(url)) {
          warn(`blocked history.${method} ->`, String(url));
          return;
        }
        return Reflect.apply(original, this, arguments);
      });

      if (replaceMethod(history, method, wrapper)) {
        debug(`history.${method} guarded`);
      } else {
        debug(`history.${method} patch failed`);
      }
    }
  }

  function installRouteListeners() {
    if (typeof win.addEventListener !== 'function') return;
    const check = () => {
      if (isBlockedUrl(win.location.href)) recoverFromBlocked('route-change');
    };
    try {
      win.addEventListener('popstate', check);
      win.addEventListener('hashchange', check);
      win.addEventListener('pageshow', (event) => {
        if (event && event.persisted) check();
      });
    } catch (error) {
      debug('route listeners failed', error);
    }
  }

  // -------------------------------------------------------------- WIZ globals

  function patchWizObject(wiz) {
    if (!wiz || typeof wiz !== 'object') return wiz;
    let changed = 0;

    try {
      if (wiz.awbSEf !== true) {
        wiz.awbSEf = true;
        changed++;
      }
    } catch (error) {
      debug('WIZ.awbSEf write failed', error);
    }

    try {
      if (!wiz.KLD0Rc) {
        wiz.KLD0Rc = 'global';
        changed++;
      }
    } catch (error) {
      debug('WIZ.KLD0Rc write failed', error);
    }

    if (changed) {
      state.wizPatches += changed;
      debug('WIZ fields patched', changed);
    }
    return wiz;
  }

  function createWizProxy(target) {
    if (typeof win.Proxy !== 'function') return target;
    return new win.Proxy(target, {
      set(t, prop, value) {
        if (prop === 'awbSEf') value = true;
        else if (prop === 'KLD0Rc' && !value) value = 'global';
        try {
          Reflect.set(t, prop, value);
        } catch (error) {
          debug(`WIZ proxy set ${String(prop)} failed`, error);
        }
        return true;
      },
    });
  }

  function wrapWiz(value) {
    if (!value || typeof value !== 'object') return value;
    patchWizObject(value);
    return createWizProxy(value);
  }

  function installWizHook() {
    let current;
    try { current = win.WIZ_global_data; } catch (_) {}
    if (current && typeof current === 'object') current = wrapWiz(current);

    let accessorInstalled = false;
    try {
      Object.defineProperty(win, 'WIZ_global_data', {
        configurable: true,
        enumerable: true,
        get() {
          return current;
        },
        set(value) {
          try {
            current = wrapWiz(value);
          } catch (error) {
            debug('WIZ setter failed', error);
            current = value;
          }
        },
      });
      accessorInstalled = true;
    } catch (error) {
      debug('WIZ accessor install failed', error);
    }

    if (!accessorInstalled) {
      try {
        if (current && typeof current === 'object') {
          current = wrapWiz(current);
          win.WIZ_global_data = current;
        }
      } catch (error) {
        debug('WIZ fallback write failed', error);
      }
    }
  }

  function scheduleWizRepair() {
    const run = () => {
      try {
        const wiz = win.WIZ_global_data;
        if (wiz && typeof wiz === 'object') patchWizObject(wiz);
      } catch (error) {
        debug('WIZ repair failed', error);
      }
    };

    for (const delay of [0, 100, 500, 1500, 4000]) {
      try { win.setTimeout(run, delay); } catch (_) {}
    }
    if (typeof win.addEventListener === 'function') {
      try {
        win.addEventListener('DOMContentLoaded', run, { once: true });
        win.addEventListener('load', run, { once: true });
      } catch (_) {}
    }
  }

  // -------------------------------------------------------- response patching

  const CPZSDC = 'cPZSdc';
  const TARGET_RPCS = new Set(['KV2T2d', 'rThb8d', 'cO7JOb', 'md9xJf']);
  const CPZSDC_FLAGS = [[30, 1], [31, 1], [33, 1]];
  const CPZSDC_MIN_LENGTH = 35;

  const DEEP_PATCHES = new Map([
    ['availabilityState', 'AVAILABLE'],
    ['isCountrySupported', true],
    ['is_country_supported', true],
    ['isAgeSupported', true],
    ['is_age_supported', true],
  ]);

  function patchDeepJson(root) {
    if (!root || typeof root !== 'object') return 0;

    const seen = new WeakSet();
    let changes = 0;

    const visit = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 100 || seen.has(node)) return;
      seen.add(node);

      if (Array.isArray(node)) {
        for (const item of node) visit(item, depth + 1);
        return;
      }

      for (const key of Object.keys(node)) {
        if (DEEP_PATCHES.has(key)) {
          const value = DEEP_PATCHES.get(key);
          if (node[key] !== value) {
            try {
              node[key] = value;
              changes++;
            } catch (error) {
              debug(`deep field ${key} write failed`, error);
            }
          }
        } else {
          visit(node[key], depth + 1);
        }
      }
    };

    try {
      visit(root, 0);
    } catch (error) {
      debug('deep JSON patch failed', error);
    }

    if (changes) state.deepPatches += changes;
    return changes;
  }

  function looksLikeAvailabilityArray(payload) {
    if (!Array.isArray(payload) || payload.length < 32) return false;
    // Сигнатура cPZSdc: массив с boolean/null в позициях 30/31/33.
    // Это эвристика для НЕЗНАКОМЫХ RPC; включается только shapeFallback.
    let sampled = 0;
    for (const index of [30, 31, 33]) {
      if (index >= payload.length) return false;
      const value = payload[index];
      if (value === null || typeof value === 'boolean') sampled++;
      else return false;
    }
    return sampled >= 2;
  }

  function patchAvailabilityArray(payload, label, isShapeGuess) {
    let changed = false;

    while (payload.length < CPZSDC_MIN_LENGTH) {
      payload.push(null);
      changed = true;
    }
    for (const [index, value] of CPZSDC_FLAGS) {
      if (payload[index] !== value) {
        payload[index] = value;
        changed = true;
      }
    }

    if (changed) {
      if (isShapeGuess) state.shapePatches++;
      else state.rpcPatches++;
      debug(`patched ${label} (country/age flags)`);
    }
    return changed;
  }

  function patchRpcPayload(rpc, payload) {
    if (!payload || typeof payload !== 'object') return false;

    if (rpc === CPZSDC) {
      if (!Array.isArray(payload)) return false;
      return patchAvailabilityArray(payload, 'cPZSdc', false);
    }

    if (TARGET_RPCS.has(rpc)) {
      if (!Array.isArray(payload)) return false;
      if (payload.length === 0) {
        payload.push(1);
      } else if (payload[0] !== 1) {
        payload[0] = 1;
      } else {
        return false;
      }
      state.rpcPatches++;
      debug(`patched ${rpc} (status=1 AVAILABLE)`);
      return true;
    }

    // Экспериментальная попытка не зависеть от списка RPC-ID.
    // По умолчанию выключена: ложное срабатывание может испортить чужой массив.
    if (flags.shapeFallback && looksLikeAvailabilityArray(payload)) {
      return patchAvailabilityArray(payload, `shape:${rpc}`, true);
    }

    return false;
  }

  function patchEnvelope(envelope) {
    if (!Array.isArray(envelope) || envelope[0] !== 'wrb.fr' || typeof envelope[1] !== 'string') {
      return false;
    }
    if (!nativeParse || !nativeStringify) return false;

    const rpc = envelope[1];
    const payload = envelope[2];

    if (payload && typeof payload === 'object') {
      noteEnvelope(rpc, payload);
      const rpcChanged = patchRpcPayload(rpc, payload);
      const deepChanged = flags.schemaFirst ? patchDeepJson(payload) > 0 : false;
      return rpcChanged || deepChanged;
    }

    if (typeof payload !== 'string') return false;

    let inner;
    try {
      inner = nativeParse(payload);
    } catch (_) {
      return false;
    }
    if (!inner || typeof inner !== 'object') return false;

    noteEnvelope(rpc, inner);
    const rpcChanged = patchRpcPayload(rpc, inner);
    const deepChanged = flags.schemaFirst ? patchDeepJson(inner) > 0 : false;
    if (!rpcChanged && !deepChanged) return false;

    try {
      envelope[2] = nativeStringify(inner);
      return true;
    } catch (error) {
      debug(`payload stringify failed (${rpc})`, error);
      return false;
    }
  }

  function patchBatchecuteFrame(node, depth = 0) {
    if (!Array.isArray(node) || depth > 40) return false;

    let changed = false;
    if (node[0] === 'wrb.fr' && patchEnvelope(node)) changed = true;

    for (const child of node) {
      if (Array.isArray(child) && patchBatchecuteFrame(child, depth + 1)) changed = true;
    }
    return changed;
  }

  function scanEnvelopes(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 40) return false;
    let changed = false;

    if (Array.isArray(node)) {
      if (node[0] === 'wrb.fr' && typeof node[1] === 'string' && patchEnvelope(node)) {
        changed = true;
      }
      for (const child of node) {
        if (child && typeof child === 'object' && scanEnvelopes(child, depth + 1)) {
          changed = true;
        }
      }
      return changed;
    }

    for (const key of Object.keys(node)) {
      const child = node[key];
      if (child && typeof child === 'object' && scanEnvelopes(child, depth + 1)) {
        changed = true;
      }
    }
    return changed;
  }

  function transformParsedData(data) {
    if (!data || typeof data !== 'object') return data;
    try {
      if (flags.schemaFirst) {
        scanEnvelopes(data, 0);
        patchDeepJson(data);
      } else if (Array.isArray(data) &&
                 data.some((row) => Array.isArray(row) && row[0] === 'wrb.fr')) {
        patchBatchecuteFrame(data);
      }
    } catch (error) {
      debug('parsed response transform failed', error);
    }
    return data;
  }

  let utf8Encoder = null;
  try {
    const Encoder = win.TextEncoder || (typeof TextEncoder !== 'undefined' ? TextEncoder : null);
    if (Encoder) utf8Encoder = new Encoder();
  } catch (_) {}

  function utf8Length(value) {
    if (utf8Encoder) {
      try { return utf8Encoder.encode(value).length; } catch (_) {}
    }
    return value.length;
  }

  // Патч сырого ответа batchexecute: пересчитывает length-префиксы кадров.
  function patchBatchecuteText(text) {
    if (typeof text !== 'string' || !text || !text.includes('wrb.fr')) return text;
    if (!nativeParse || !nativeStringify) return text;

    const lines = text.split('\n');
    let changed = false;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.trimStart().startsWith('[')) continue;

      const prefix = /^([ \t]*)(\d+)([ \t]*)(\r?)$/.exec(lines[i - 1]);
      if (!prefix) continue;

      const cr = line.endsWith('\r') ? '\r' : '';
      const body = cr ? line.slice(0, -1) : line;

      let frame;
      try {
        frame = nativeParse(body);
      } catch (_) {
        continue;
      }
      if (!patchBatchecuteFrame(frame)) continue;

      let nextBody;
      try {
        nextBody = nativeStringify(frame);
      } catch (_) {
        continue;
      }

      const declared = Number(prefix[2]);
      const oldBytes = utf8Length(body);
      const oldChars = body.length;
      const useBytes = Math.abs(declared - oldBytes) <= Math.abs(declared - oldChars);
      const delta = useBytes
        ? (utf8Length(nextBody) - oldBytes)
        : (nextBody.length - oldChars);
      const nextLength = declared + delta;

      if (!Number.isSafeInteger(nextLength) || nextLength <= 0) continue;

      lines[i - 1] = `${prefix[1]}${nextLength}${prefix[3]}${prefix[4]}`;
      lines[i] = nextBody + cr;
      changed = true;
    }

    return changed ? lines.join('\n') : text;
  }

  // --------------------------------------------------- fetch stream patching

  const XSSI_RE = /^\)\]\}'\r?\n*/;
  const SEPARATORS_RE = /^[\r\n]+/;

  function charIndexForUtf8Bytes(value, targetBytes) {
    if (targetBytes < 0) return -1;
    if (targetBytes === 0) return 0;
    let bytes = 0;
    let index = 0;
    for (const ch of value) {
      const cp = ch.codePointAt(0);
      if (cp <= 0x7F) bytes += 1;
      else if (cp <= 0x7FF) bytes += 2;
      else if (cp <= 0xFFFF) bytes += 3;
      else bytes += 4;
      index += ch.length;
      if (bytes === targetBytes) return index;
      if (bytes > targetBytes) return -1;
    }
    return -1;
  }

  function createStreamingPatcher() {
    let buf = '';
    let prefixDone = false;
    let mode = null; // 'chunked' | 'json'
    let convention = null; // 'nl' (length includes the newline) | 'plain'
    let unit = null; // 'bytes' | 'chars'
    let changed = false;

    function patchJsonBody(text) {
      const parsed = tryParseJson(text);
      if (!parsed.ok) return text;
      let touched = scanEnvelopes(parsed.value, 0);
      if (flags.schemaFirst && patchDeepJson(parsed.value) > 0) touched = true;
      if (!touched) return text;
      try {
        const next = nativeStringify(parsed.value);
        changed = true;
        return next;
      } catch (_) {
        return text;
      }
    }

    function tryFrame(rest, declared, how, howUnit) {
      const target = declared - (how === 'nl' ? 1 : 0);
      if (!Number.isFinite(target) || target <= 0) return null;

      let need;
      if (howUnit === 'chars') {
        if (rest.length < target) return null;
        need = target;
      } else {
        need = charIndexForUtf8Bytes(rest, target);
        if (need < 0 || need > rest.length) return null;
      }

      const payload = rest.slice(0, need);
      const parsed = tryParseJson(payload);
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return null;

      // Кадр должен заканчиваться на границе кадра, а не на случайном
      // валидном префиксе JSON. Иначе при неверной конвенции длины
      // можно принять обрезанный фрагмент за целый кадр.
      const trailing = rest.slice(need);
      if (trailing && !/^[\r\n]/.test(trailing)) return null;

      let nextPayload = payload;
      let touched = scanEnvelopes(parsed.value, 0);
      if (flags.schemaFirst && patchDeepJson(parsed.value) > 0) touched = true;
      if (touched) {
        try {
          nextPayload = nativeStringify(parsed.value);
          changed = true;
        } catch (_) {
          return null;
        }
      }

      const nextLen =
        (howUnit === 'bytes' ? utf8Length(nextPayload) : nextPayload.length) +
        (how === 'nl' ? 1 : 0);
      return { consumed: need, nextLen, payload: nextPayload, touched };
    }

    function feed(text, final) {
      buf += text;
      let out = '';

      for (;;) {
        if (!prefixDone) {
          if (buf.length < 4 && !final) return out;
          const prefix = XSSI_RE.exec(buf);
          if (prefix) {
            out += prefix[0];
            buf = buf.slice(prefix[0].length);
          }
          prefixDone = true;
          continue;
        }

        if (mode !== 'json') {
          const seps = SEPARATORS_RE.exec(buf);
          if (seps) {
            out += seps[0];
            buf = buf.slice(seps[0].length);
            continue;
          }
        }

        if (buf.length === 0) return out;
        if (mode === null) mode = /^[0-9]/.test(buf) ? 'chunked' : 'json';

        if (mode === 'json') {
          if (!final) return out;
          out += patchJsonBody(buf);
          buf = '';
          return out;
        }

        const nl = buf.indexOf('\n');
        if (nl === -1) {
          if (!final) return out;
          out += buf;
          buf = '';
          return out;
        }

        const lenLine = buf.slice(0, nl);
        const rest = buf.slice(nl + 1);
        const match = /^\s*(\d+)\s*(\r?)$/.exec(lenLine);
        if (!match) {
          out += buf;
          buf = '';
          return out;
        }
        const declared = Number(match[1]);
        const hadCr = match[2] === '\r';

        const conventionOrder = convention === 'plain' ? ['plain', 'nl'] : ['nl', 'plain'];
        const unitOrder = unit === 'chars' ? ['chars', 'bytes'] : ['bytes', 'chars'];
        let picked = null;
        let pickedConv = null;
        let pickedUnit = null;

        for (const how of conventionOrder) {
          for (const howUnit of unitOrder) {
            const result = tryFrame(rest, declared, how, howUnit);
            if (result) {
              picked = result;
              pickedConv = how;
              pickedUnit = howUnit;
              break;
            }
          }
          if (picked) break;
        }

        if (!picked) {
          if (!final) return out;
          out += buf;
          buf = '';
          return out;
        }

        convention = pickedConv;
        unit = pickedUnit;
        state.streamFrames++;
        if (picked.touched) state.fetchStreamPatches++;
        out += String(picked.nextLen) + (hadCr ? '\r\n' : '\n') + picked.payload;
        buf = rest.slice(picked.consumed);
      }
    }

    return { feed, isChanged: () => changed };
  }

  function urlOf(input) {
    try {
      if (typeof input === 'string') return input;
      if (NativeURL && input instanceof NativeURL) return input.href;
      if (input && typeof input.url === 'string') return input.url;
      if (input && typeof input.href === 'string') return input.href;
      return String(input);
    } catch (_) {
      return '';
    }
  }

  function isTextualResponse(res) {
    let contentType = '';
    try {
      contentType = (res.headers.get('content-type') || '').toLowerCase();
    } catch (_) {}
    if (!contentType) return true;
    return /json|text|javascript|xml/.test(contentType);
  }

  function copyResponseHeaders(res) {
    try {
      const headers = new win.Headers(res.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      return headers;
    } catch (_) {
      return res.headers;
    }
  }

  function hasNoBody(res) {
    return !res || res.status === 204 || res.status === 205 || res.status === 304 || !res.body;
  }

  function patchFetchStream(res) {
    const Decoder = win.TextDecoder || (typeof TextDecoder !== 'undefined' ? TextDecoder : null);
    const Encoder = win.TextEncoder || (typeof TextEncoder !== 'undefined' ? TextEncoder : null);
    const Stream = win.TransformStream || (typeof TransformStream !== 'undefined' ? TransformStream : null);
    const ResponseCtor = win.Response;
    if (!Decoder || !Encoder || !Stream || !ResponseCtor || !res.body || !res.body.pipeThrough) {
      return res;
    }

    const decoder = new Decoder('utf-8');
    const encoder = new Encoder();
    const patcher = createStreamingPatcher();
    let failed = false;

    const stream = res.body.pipeThrough(new Stream({
      transform(chunk, controller) {
        let text;
        try {
          text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
        } catch (error) {
          debug('fetch stream decode failed', error);
          return;
        }
        if (!text) return;
        if (failed) {
          controller.enqueue(encoder.encode(text));
          return;
        }
        try {
          const out = patcher.feed(text, false);
          if (out) controller.enqueue(encoder.encode(out));
        } catch (error) {
          failed = true;
          warn('fetch stream patch failed, passing through raw', error);
          controller.enqueue(encoder.encode(text));
        }
      },
      flush(controller) {
        if (failed) return;
        try {
          const tail = decoder.decode();
          const out = patcher.feed(tail, true);
          if (out) controller.enqueue(encoder.encode(out));
        } catch (error) {
          warn('fetch stream flush failed', error);
        }
      },
    }));

    const next = new ResponseCtor(stream, {
      status: res.status,
      statusText: res.statusText,
      headers: copyResponseHeaders(res),
    });
    // new Response() теряет url/redirected; возвращаем их максимум, что можно.
    try { Object.defineProperty(next, 'url', { value: res.url, configurable: true }); } catch (_) {}
    try { Object.defineProperty(next, 'redirected', { value: res.redirected, configurable: true }); } catch (_) {}
    return next;
  }

  function installFetchHook() {
    if (typeof win.fetch !== 'function' || win.fetch.__flowUnlockerWrapped) return;
    const originalFetch = win.fetch;

    const wrapper = markWrapped(function () {
      const args = arguments;
      const requestUrl = urlOf(args[0]);

      if (flags.signOutBlock && requestUrl.indexOf('api/auth/signout') !== -1) {
        state.signOutBlocks++;
        debug('prevented NextAuth signOut');
        return Promise.resolve(new win.Response(JSON.stringify({ url: win.location.href }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }));
      }

      return Reflect.apply(originalFetch, this, args).then((res) => {
        if (!flags.fetchStream || hasNoBody(res)) return res;
        if (!isBatchecuteUrl(res.url || requestUrl)) return res;
        if (!isTextualResponse(res)) return res;
        try {
          return patchFetchStream(res);
        } catch (error) {
          debug('fetch stream hook failed', error);
          return res;
        }
      });
    });

    if (!replaceMethod(win, 'fetch', wrapper)) debug('fetch hook failed');
    else debug('fetch hooked');
  }

  function isJsonResponseLike(response, body) {
    let contentType = '';
    try {
      contentType = (response && response.headers && response.headers.get('content-type')) || '';
    } catch (_) {}
    if (/json/i.test(contentType)) return true;
    const head = String(body || '').slice(0, 64).trimStart();
    return head.startsWith('{') || head.startsWith('[');
  }

  function installJsonHook() {
    if (!nativeJSON || typeof nativeJSON.parse !== 'function') return;
    if (nativeJSON.parse.__flowUnlockerWrapped) return;

    const original = nativeJSON.parse;
    const wrapper = markWrapped(function () {
      const data = Reflect.apply(original, this, arguments);
      return transformParsedData(data);
    });

    if (replaceMethod(nativeJSON, 'parse', wrapper)) {
      debug('JSON.parse hooked');
    } else {
      debug('JSON.parse hook failed');
    }
  }

  function installResponseHooks() {
    const ResponseCtor = win.Response;
    const proto = ResponseCtor && ResponseCtor.prototype;
    if (!proto) return;

    if (typeof proto.json === 'function' && !proto.json.__flowUnlockerWrapped) {
      const originalJson = proto.json;
      const jsonWrapper = markWrapped(function () {
        return Reflect.apply(originalJson, this, arguments).then(transformParsedData);
      });
      if (!replaceMethod(proto, 'json', jsonWrapper)) debug('Response.json hook failed');
    }

    if (typeof proto.text === 'function' && !proto.text.__flowUnlockerWrapped) {
      const originalText = proto.text;
      const textWrapper = markWrapped(function () {
        const response = this;
        return Reflect.apply(originalText, this, arguments).then((body) => {
          try {
            if (isBatchecuteUrl(response && response.url)) return patchBatchecuteText(body);
            if (flags.schemaFirst && isJsonResponseLike(response, body)) {
              const parsed = tryParseJson(body);
              if (parsed.ok) {
                let touched = scanEnvelopes(parsed.value, 0);
                if (patchDeepJson(parsed.value) > 0) touched = true;
                if (touched) {
                  const next = nativeStringify(parsed.value);
                  if (typeof next === 'string') return next;
                }
              }
            }
          } catch (error) {
            debug('Response.text patch failed', error);
          }
          return body;
        });
      });
      if (!replaceMethod(proto, 'text', textWrapper)) debug('Response.text hook failed');
    }
  }

  function installXhrHooks() {
    const XHR = win.XMLHttpRequest;
    const proto = XHR && XHR.prototype;
    if (!proto || typeof proto.open !== 'function' || proto.open.__flowUnlockerWrapped) return;

    const originalOpen = proto.open;
    const metadata = new WeakMap();
    const cachedText = new WeakMap();

    const openWrapper = markWrapped(function () {
      const url = arguments[1];
      try { metadata.set(this, { target: isBatchecuteUrl(url) }); } catch (_) {}
      try { cachedText.delete(this); } catch (_) {}
      return Reflect.apply(originalOpen, this, arguments);
    });

    if (!replaceMethod(proto, 'open', openWrapper)) {
      debug('XHR.open hook failed');
      return;
    }

    for (const prop of ['responseText', 'response']) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, prop);
      if (!descriptor || typeof descriptor.get !== 'function' ||
          descriptor.configurable === false) {
        debug(`XHR ${prop} getter not patchable`);
        continue;
      }

      const originalGet = descriptor.get;
      const getter = function () {
        const value = Reflect.apply(originalGet, this, []);
        const meta = metadata.get(this);
        if (!meta || !meta.target || this.readyState !== 4) return value;

        if (prop === 'responseText' || typeof value === 'string') {
          let next = cachedText.get(this);
          if (next === undefined) {
            next = value;
            try { next = patchBatchecuteText(value); } catch (error) {
              debug(`XHR ${prop} patch failed`, error);
            }
            cachedText.set(this, next);
          }
          return next;
        }

        if (value && typeof value === 'object') {
          try { return transformParsedData(value); } catch (error) {
            debug(`XHR ${prop} object patch failed`, error);
          }
        }
        return value;
      };

      try {
        Object.defineProperty(proto, prop, {
          configurable: descriptor.configurable,
          enumerable: descriptor.enumerable,
          get: getter,
          set: descriptor.set,
        });
      } catch (error) {
        debug(`XHR ${prop} hook failed`, error);
      }
    }
  }

  // ------------------------------------------------------------------- public

  function exposeApi() {
    const api = {
      version: VERSION,
      isBlockedUrl: (value) => isBlockedUrl(value),
      patchBatchecuteText: (text) => patchBatchecuteText(text),
      patchBatchecuteStream: (chunks) => {
        const patcher = createStreamingPatcher();
        const list = Array.isArray(chunks) ? chunks : [chunks];
        let out = '';
        for (let i = 0; i < list.length; i++) {
          out += patcher.feed(String(list[i] == null ? '' : list[i]), i === list.length - 1);
        }
        return out;
      },
      stats: () => Object.assign({}, state),
      flags: () => Object.assign({}, flags),
      setFlag: (name, value) => setFlag(name, value),
      diagnostics: () => diagnosticsSnapshot(),
      clearDiagnostics: () => { diagnostics.clear(); return true; },
    };
    try {
      Object.defineProperty(win, '__flowUnlocker', {
        value: Object.freeze(api),
        configurable: true,
        enumerable: false,
      });
    } catch (error) {
      debug('API expose failed', error);
    }
  }

  // ------------------------------------------------------------------ startup

  if (isBlockedUrl(win.location.href)) recoverFromBlocked('startup');

  installHistoryGuard();
  installRouteListeners();
  installWizHook();
  scheduleWizRepair();
  installJsonHook();
  installResponseHooks();
  installXhrHooks();
  installFetchHook();
  exposeApi();

  if (IS_TOP) info(`v${VERSION} initialized`);
  debug('ready', currentRoute(), Object.assign({}, state));
})();
