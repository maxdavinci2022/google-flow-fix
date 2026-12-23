const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'flow-unlocker.user.js'), 'utf8');

function makeWindow() {
  const noop = () => {};
  const storage = () => ({ getItem: () => null, setItem: noop, removeItem: noop });
  const XHR = function XHR() {};
  XHR.prototype.open = function open() {};
  Object.defineProperty(XHR.prototype, 'responseText', {
    configurable: true,
    get() { return ''; },
  });
  Object.defineProperty(XHR.prototype, 'response', {
    configurable: true,
    get() { return ''; },
  });

  const win = {
    location: { href: 'https://flow.google.com/', pathname: '/', hash: '' },
    history: {},
    addEventListener: noop,
    setTimeout: () => 0,
    localStorage: storage(),
    sessionStorage: storage(),
    console,
    URL,
    JSON,
    TextDecoder,
    TextEncoder,
    TransformStream,
    Response,
    Headers,
    XMLHttpRequest: XHR,
    fetch: async (input) => {
      if (typeof win.__mockFetch === 'function') return win.__mockFetch(input);
      return new Response('', { status: 200 });
    },
    document: { addEventListener: noop },
  };
  win.window = win;
  win.self = win;
  win.top = win;
  return win;
}

const win = makeWindow();
const context = {
  window: win,
  unsafeWindow: win,
  console,
  URL,
  JSON,
  TextDecoder,
  TextEncoder,
  TransformStream,
  Response,
  Headers,
};
vm.createContext(context);
vm.runInContext(source, context);

const api = win.__flowUnlocker;
if (!api) throw new Error('API not exposed');

function buildFrame(declaredMode) {
  const data = Array(35).fill(null);
  data[0] = 'Привет🙂';
  data[14] = 'строка';
  data[30] = false;
  data[31] = false;
  data[33] = false;
  const envelope = [['wrb.fr', 'cPZSdc', JSON.stringify(data), null, null, null, 'generic']];
  const line = JSON.stringify(envelope);
  const declared = Buffer.byteLength(line) + (declaredMode === 'nl' ? 1 : 0);
  return {
    data,
    line,
    raw: `)]}'\n\n${declared}\n${line}\n`,
  };
}

function parseFrame(text, mode) {
  const rows = text.split('\n').filter((row) => row && row !== ")]}'");
  const body = rows[1];
  const prefix = Number(rows[0]);
  const outer = JSON.parse(body);
  const inner = JSON.parse(outer[0][2]);
  const expected = Buffer.byteLength(body) + (mode === 'nl' ? 1 : 0);
  return { inner, prefix, expected, body };
}

for (const mode of ['nl', 'plain']) {
  const frame = buildFrame(mode);

  const full = api.patchBatchecuteText(frame.raw);
  const parsedFull = parseFrame(full, mode);
  if (!parsedFull.inner[30] || !parsedFull.inner[31] || !parsedFull.inner[33]) {
    throw new Error(`full patch flags failed (${mode})`);
  }
  if (parsedFull.prefix !== parsedFull.expected) {
    throw new Error(`full patch length failed (${mode}): ${parsedFull.prefix} !== ${parsedFull.expected}`);
  }

  const chunks = [];
  for (let i = 0; i < frame.raw.length; i += 7) chunks.push(frame.raw.slice(i, i + 7));
  const streamed = api.patchBatchecuteStream(chunks);
  const parsedStream = parseFrame(streamed, mode);
  if (!parsedStream.inner[30] || !parsedStream.inner[31] || !parsedStream.inner[33]) {
    throw new Error(`stream patch flags failed (${mode})`);
  }
  if (parsedStream.prefix !== parsedStream.expected) {
    throw new Error(`stream patch length failed (${mode}): ${parsedStream.prefix} !== ${parsedStream.expected}`);
  }
  if (parsedStream.inner[0] !== 'Привет🙂' || parsedStream.inner[14] !== 'строка') {
    throw new Error(`stream payload corrupted (${mode})`);
  }
}

const plain = buildFrame('plain').raw;
const twice = api.patchBatchecuteText(api.patchBatchecuteText(plain));
if (twice !== api.patchBatchecuteText(plain)) throw new Error('text patch not idempotent');

(async () => {
  const frame = buildFrame('nl');
  const bytes = new TextEncoder().encode(frame.raw);
  win.__mockFetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) {
        controller.enqueue(bytes.slice(i, i + 3));
      }
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/plain' } });

  const response = await win.fetch('https://flow.google.com/data/batchecute?rpcids=cPZSdc');
  const text = await response.text();
  const parsed = parseFrame(text, 'nl');
  if (!parsed.inner[30] || !parsed.inner[31] || !parsed.inner[33]) {
    throw new Error('fetch stream flags failed');
  }
  if (parsed.prefix !== parsed.expected) {
    throw new Error(`fetch stream length failed: ${parsed.prefix} !== ${parsed.expected}`);
  }
  if (parsed.inner[0] !== 'Привет🙂') throw new Error('fetch stream payload corrupted');

  console.log(JSON.stringify({
    ok: true,
    flags: api.flags(),
    stats: api.stats(),
    diagnosticCount: api.diagnostics().length,
  }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
