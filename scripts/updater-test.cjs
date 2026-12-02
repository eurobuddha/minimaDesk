/*
 * updater-test.cjs — guards on minimaDesk's own update channel (main/updater.js). Ported from minimaCore Desktop's
 * scripts/updater-test.cjs (0.20.38) — the same updater lineage.
 *
 * The automatic background check runs with no user action, and this machine runs a Minima node with RPC on
 * loopback. An https feed (or any https hop) must never be able to redirect the updater to http://127.0.0.1:<port>/…
 * Plain http is allowed only when the configured feed itself is loopback http. Also: mandatory sha256, this app's
 * own installer only, and capped bodies.
 *
 * No network: http/https .get are stubbed; every requested URL is recorded.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

const DOWNLOADS = fs.mkdtempSync(path.join(os.tmpdir(), 'mdesk-upd-dl-'));
const USERDATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mdesk-upd-ud-'));
const CONFIG = path.join(USERDATA, 'config.json');

// ---- stub electron before updater is required ------------------------------
const realLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') {
    return {
      app: { getVersion: () => '0.7.0', getPath: (k) => (k === 'downloads' ? DOWNLOADS : USERDATA) },
      shell: { showItemInFolder() {} },
      safeStorage: { isEncryptionAvailable: () => false },
    };
  }
  return realLoad.apply(this, arguments);
};
const updater = require('../main/updater');

// ---- stub the transport ----------------------------------------------------
const realHttpGet = http.get, realHttpsGet = https.get;

/** routes: { url: {status, headers, body} } — anything unrouted 404s. Returns the list of URLs requested. */
function stubGet(routes) {
  const seen = [];
  const make = () => (u, opts, cb) => {
    const url = typeof u === 'string' ? u : u.toString();
    seen.push(url);
    const r = routes[url] || { status: 404, body: '' };
    const res = new EventEmitter();
    res.statusCode = r.status || 200;
    res.headers = r.headers || {};
    res.resume = () => {};
    const req = new EventEmitter();
    let destroyed = false;
    req.destroy = (err) => { destroyed = true; if (err) setImmediate(() => req.emit('error', err)); };
    setImmediate(() => {
      cb(res);
      setImmediate(() => {
        // deliver in chunks, so a cap is hit mid-transfer and the rest is never delivered
        const body = r.body == null ? Buffer.alloc(0) : Buffer.from(r.body);
        for (let i = 0; i < body.length && !destroyed; i += 8) res.emit('data', body.subarray(i, i + 8));
        if (!destroyed) res.emit('end');
      });
    });
    return req;
  };
  http.get = make(); https.get = make();
  return seen;
}
function restore() { http.get = realHttpGet; https.get = realHttpsGet; try { fs.rmSync(CONFIG); } catch (e) {} }
function useFeed(url) { fs.writeFileSync(CONFIG, JSON.stringify({ nodeKind: 'parlons', updateFeed: url })); }

const FEED = 'https://eurobuddha.com/pandaapps/minimadesk.json';
const ASSET = 'https://github.com/eurobuddha/minimaDesk/releases/download/v9.9.9/minimaDesk-9.9.9-arm64-notarized.dmg';
const NODE_RPC = 'http://127.0.0.1:20005/send%20address:Mx00%20amount:1';
const PAYLOAD = Buffer.from('pretend this is a dmg, long enough for several chunks');
const GOOD_SHA = crypto.createHash('sha256').update(PAYLOAD).digest('hex');

function feed(platformRow) {
  const key = process.platform === 'darwin' ? (process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64')
    : process.platform === 'win32' ? (process.arch === 'arm64' ? 'win-arm64' : 'win-x64')
    : (process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64');
  return JSON.stringify({ app: 'minimaDesk', version: '9.9.9', notes: 'n', date: '2026-01-01', platforms: { [key]: platformRow } });
}
const goodRow = () => ({ file: ASSET, sha256: GOOD_SHA, size: PAYLOAD.length });

// ---- the loopback hole -----------------------------------------------------

test('the automatic check: an https feed that 302s to http://127.0.0.1 is refused and the loopback URL is never requested', async () => {
  const seen = stubGet({ [FEED]: { status: 302, headers: { location: NODE_RPC } }, [NODE_RPC]: { body: feed(goodRow()) } });
  try {
    const s = await updater.check();
    assert.match(s.error, /non-https/);
    assert.strictEqual(s.available, false);
    assert.ok(!seen.includes(NODE_RPC), 'the loopback URL was never requested');
  } finally { restore(); }
});

test('the automatic check: an https hop further down the chain cannot reach loopback either', async () => {
  const HOP = 'https://cdn.example/minimadesk.json';
  const seen = stubGet({ [FEED]: { status: 302, headers: { location: HOP } }, [HOP]: { status: 301, headers: { location: NODE_RPC } }, [NODE_RPC]: { body: feed(goodRow()) } });
  try {
    const s = await updater.check();
    assert.match(s.error, /non-https/);
    assert.ok(seen.includes(HOP) && !seen.includes(NODE_RPC));
  } finally { restore(); }
});

test('the download: a 302 from the https asset to http://127.0.0.1 is refused and never requested', async () => {
  const seen = stubGet({ [FEED]: { body: feed(goodRow()) }, [ASSET]: { status: 302, headers: { location: NODE_RPC } }, [NODE_RPC]: { body: PAYLOAD } });
  try {
    assert.strictEqual((await updater.check()).available, true);
    await assert.rejects(() => updater.download(), /non-https/);
    assert.ok(!seen.includes(NODE_RPC), 'the loopback URL was never requested');
  } finally { restore(); }
});

test('an https feed whose file is loopback http is NOT offered', async () => {
  stubGet({ [FEED]: { body: feed({ file: 'http://127.0.0.1:20005/minimaDesk-9.9.9-arm64.dmg', sha256: GOOD_SHA, size: PAYLOAD.length }) } });
  try {
    const s = await updater.check();
    assert.strictEqual(s.error, '');
    assert.strictEqual(s.available, false);
    await assert.rejects(() => updater.download(), /no update to download/);
  } finally { restore(); }
});

test('a redirect to plain http anywhere cannot downgrade the transfer', async () => {
  const INSECURE = 'http://evil.example/minimaDesk-9.9.9-arm64.dmg';
  const seen = stubGet({ [FEED]: { body: feed(goodRow()) }, [ASSET]: { status: 302, headers: { location: INSECURE } }, [INSECURE]: { body: PAYLOAD } });
  try {
    await updater.check();
    await assert.rejects(() => updater.download(), /non-https/);
    assert.ok(!seen.includes(INSECURE));
  } finally { restore(); }
});

test('a plain-http non-loopback feed is refused outright', async () => {
  useFeed('http://eurobuddha.com/pandaapps/minimadesk.json');
  const seen = stubGet({});
  try {
    const s = await updater.check();
    assert.match(s.error, /must be https/);
    assert.strictEqual(seen.length, 0);
  } finally { restore(); }
});

test('a self-hosted LOOPBACK feed still works end to end with a loopback file', async () => {
  const LFEED = 'http://127.0.0.1:8080/minimadesk.json', LFILE = 'http://127.0.0.1:8080/minimaDesk-9.9.9-arm64.dmg';
  useFeed(LFEED);
  stubGet({ [LFEED]: { body: feed({ file: LFILE, sha256: GOOD_SHA, size: PAYLOAD.length }) }, [LFILE]: { body: PAYLOAD } });
  try {
    assert.strictEqual((await updater.check()).available, true);
    const dest = await updater.download();
    assert.deepStrictEqual(fs.readFileSync(dest), PAYLOAD);
  } finally { restore(); }
});

test('0.7.100: switching the config to a loopback feed AFTER an https check does not open loopback to the download', async () => {
  // reviewer's repro on 0.7.99: check() on the https feed, config.updateFeed -> http://127.0.0.1:8080/…, Download ->
  // the asset 302s to the node's RPC. download() must use the origin the CHECK saw, not re-read the config.
  const seen = stubGet({ [FEED]: { body: feed(goodRow()) }, [ASSET]: { status: 302, headers: { location: NODE_RPC } }, [NODE_RPC]: { body: PAYLOAD } });
  try {
    assert.strictEqual((await updater.check()).available, true);
    useFeed('http://127.0.0.1:8080/minimadesk.json');
    await assert.rejects(() => updater.download(), /non-https/);
    assert.ok(!seen.includes(NODE_RPC), 'the loopback URL was never requested');
  } finally { restore(); }
});

test('0.7.100: with an https feed the file must be a minimaDesk GitHub release asset', async () => {
  const ELSEWHERE = 'https://cdn.example/eurobuddha/minimaDesk/releases/download/v9.9.9/minimaDesk-9.9.9-arm64-notarized.dmg';
  const seen = stubGet({ [FEED]: { body: feed({ file: ELSEWHERE, sha256: GOOD_SHA, size: PAYLOAD.length }) }, [ELSEWHERE]: { body: PAYLOAD } });
  try {
    const s = await updater.check();
    assert.strictEqual(s.available, false);
    assert.match(s.note, /not a minimaDesk GitHub release asset/);
    await assert.rejects(() => updater.download(), /no update to download/);
    assert.ok(!seen.includes(ELSEWHERE));
  } finally { restore(); }
});

test('0.7.100: a newer row that is held back says why (status.note), an offered one says nothing', async () => {
  const cases = [
    [{ file: ASSET, size: 1 }, /no sha256/],
    [{ file: 'http://127.0.0.1:20005/minimaDesk-9.9.9-arm64.dmg', sha256: GOOD_SHA, size: 1 }, /not a minimaDesk GitHub release asset/],
    [{ file: ASSET.replace('minimaDesk-9.9.9', 'minimaCore-9.9.9'), sha256: GOOD_SHA, size: 1 }, /not a minimaDesk installer/],
    [{ sha256: GOOD_SHA, size: 1 }, /lists no file/],
    [{ file: ASSET, sha256: GOOD_SHA, size: 2 * 1024 * 1024 * 1024 }, /over 1 GB/],
  ];
  for (const [row, why] of cases) {
    stubGet({ [FEED]: { body: feed(row) } });
    try {
      const s = await updater.check();
      assert.strictEqual(s.available, false, String(why));
      assert.strictEqual(s.error, '');
      assert.match(s.note, /^minimaDesk 9\.9\.9 is published but not offered: /);
      assert.match(s.note, why);
    } finally { restore(); }
  }
  stubGet({ [FEED]: { body: feed(goodRow()) } });
  try { const s = await updater.check(); assert.strictEqual(s.available, true); assert.strictEqual(s.note, ''); } finally { restore(); }
});

// ---- own installer, hash, size, caps --------------------------------------

test("a row naming another app's installer is not offered", async () => {
  stubGet({ [FEED]: { body: feed({ file: ASSET.replace('minimaDesk-9.9.9', 'minimaCore-9.9.9'), sha256: GOOD_SHA, size: PAYLOAD.length }) } });
  try {
    const s = await updater.check();
    assert.strictEqual(s.available, false);
    assert.match(s.note, /not a minimaDesk installer/);
    assert.strictEqual(s.file, '', 'the other app\'s file is cleared');
  } finally { restore(); }
});

test('the three real release asset names count as this app\'s installer', async () => {
  for (const name of ['minimaDesk-9.9.9-arm64-notarized.dmg', 'minimaDesk.Setup.9.9.9.exe', 'minimaDesk-9.9.9.AppImage']) {
    stubGet({ [FEED]: { body: feed({ file: 'https://github.com/eurobuddha/minimaDesk/releases/download/v9.9.9/' + name, sha256: GOOD_SHA, size: 1 }) } });
    try { assert.strictEqual((await updater.check()).available, true, name); } finally { restore(); }
  }
});

test('a feed row with no sha256 is NOT offered', async () => {
  stubGet({ [FEED]: { body: feed({ file: ASSET, size: PAYLOAD.length }) } });
  try {
    const s = await updater.check();
    assert.strictEqual(s.error, '');
    assert.strictEqual(s.available, false);
    await assert.rejects(() => updater.download(), /no update to download|no sha256/);
  } finally { restore(); }
});

test('a hashed update downloads, verifies and is written', async () => {
  stubGet({ [FEED]: { body: feed(goodRow()) }, [ASSET]: { body: PAYLOAD } });
  try {
    assert.strictEqual((await updater.check()).available, true);
    const dest = await updater.download();
    assert.deepStrictEqual(fs.readFileSync(dest), PAYLOAD);
    assert.ok(!fs.existsSync(dest + '.part'));
  } finally { restore(); }
});

test('a wrong sha256 is refused', async () => {
  stubGet({ [FEED]: { body: feed({ file: ASSET, sha256: 'f'.repeat(64), size: PAYLOAD.length }) }, [ASSET]: { body: PAYLOAD } });
  try { await updater.check(); await assert.rejects(() => updater.download(), /sha256 mismatch/); } finally { restore(); }
});

test('a download body larger than the feed size is cut off mid-transfer', async () => {
  const BIG = Buffer.alloc(PAYLOAD.length * 4, 1);
  stubGet({ [FEED]: { body: feed(goodRow()) }, [ASSET]: { body: BIG } });
  try { await updater.check(); await assert.rejects(() => updater.download(), /larger than the feed says/); } finally { restore(); }
});

test('a feed body over 1 MB is cut off', async () => {
  stubGet({ [FEED]: { body: Buffer.alloc(1024 * 1024 + 64, 0x20) } });
  try { const s = await updater.check(); assert.match(s.error, /larger than the feed says/); } finally { restore(); }
});

test.after(() => { for (const d of [DOWNLOADS, USERDATA]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} } });
