/*
 * updater.js — minimaDesk learns about its own updates (ported from minimacore-desktop, 0.7.18) from a one-app store feed.
 *
 * The feed is a single manifest-only JSON (the PandaApps convention: metadata in the feed, binaries on
 * GitHub Releases, sha256 per file), served from the eurobuddha.com store host:
 *   https://eurobuddha.com/pandaapps/minimadesk.json
 *   { "app": "minimaDesk", "version": "0.7.18", "date": "…", "notes": "…",
 *     "platforms": { "mac-arm64": { "file": "https://github.com/eurobuddha/minimaDesk/releases/download/v0.7.18/minimaDesk-0.7.18-arm64.dmg", "sha256": "…", "size": 154786107 }, "win-x64": {…}, "linux-x64": {…} } }
 * check(): GET the feed (host-pinned, 20 s, never an error to the user), compare with app.getVersion().
 * download(): fetch the platform's file to ~/Downloads, verify sha256 + size, reveal it. No silent install — the
 * user drags the signed DMG (or runs the installer) exactly as for a fresh install.
 * config.updateFeed overrides the URL for a self-hosted feed.
 *
 * TRANSPORT RULES (0.7.99, ported from minimaCore Desktop 0.20.38): https on EVERY hop (a redirect is re-checked).
 * Plain http is allowed ONLY to loopback, and ONLY when the URL the updater was handed (the feed) is itself loopback
 * http. Without that origin rule an https feed, or any https hop of it, could 302 the AUTOMATIC background check to
 * http://127.0.0.1:<a local node's RPC port>/<command> — a GET the node would run, with no user action. minimaDesk
 * runs a node on this machine. The sha256 is MANDATORY, the file must be THIS app's installer, and every body is
 * capped (feed 1 MB; download the feed's size, never over 1 GB) — the transfer is aborted when the cap is passed.
 * 0.7.100: download() uses the loopback origin the CHECK saw (status.feedLoopback), never the config read again; with
 * a non-loopback feed the file must be one of this repo's GitHub release assets; a newer row that is held back says
 * why in status.note (Settings shows it).
 */
const { app, shell } = require("electron");
const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("./config");

const DEFAULT_FEED = "https://eurobuddha.com/pandaapps/minimadesk.json";
const CHECK_EVERY_MS = 6 * 3600_000;
const FEED_MAX_BYTES = 1024 * 1024;
const DOWNLOAD_MAX_BYTES = 1024 * 1024 * 1024;
// This app's release asset names: minimaDesk-<ver>-arm64-notarized.dmg, minimaDesk-<ver>.AppImage,
// minimaDesk.Setup.<ver>.exe (GitHub turns the NSIS name's spaces into dots).
const OWN_INSTALLER = /^minimaDesk(-|\.Setup\.)/;
// With a non-loopback feed the installer comes from this repo's releases and nowhere else.
const RELEASES = "https://github.com/eurobuddha/minimaDesk/releases/download/";

let status = { checkedAt: 0, feedLoopback: false, note: "", available: false, version: "", notes: "", date: "", file: "", sha256: "", size: 0, error: "", downloaded: "" };
let timer = null;

function feedUrl() { const c = config.load(); return (c.updateFeed && String(c.updateFeed).trim()) || DEFAULT_FEED; }
function platformKey() {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return process.platform === "darwin" ? "mac-" + arch : process.platform === "win32" ? "win-" + arch : "linux-" + arch;
}
/** semver-ish compare on the numeric dotted part: 1 if a > b, -1 if a < b, 0 if equal. */
function cmpVersion(a, b) {
  const pa = String(a || "").split(/[.-]/).map(x => parseInt(x, 10)), pb = String(b || "").split(/[.-]/).map(x => parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0, y = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
function isLoopbackHttp(u) { return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost"); }
/** https always; plain http ONLY to loopback, and only when the chain STARTED at a loopback feed. */
function schemeOk(u, loopbackOrigin) { return u.protocol === "https:" || (!!loopbackOrigin && isLoopbackHttp(u)); }
/** Where the installer may come from: a loopback feed may name https or loopback http; any other feed only RELEASES. */
function fileAllowed(u, loopbackOrigin) { return loopbackOrigin ? schemeOk(u, true) : u.href.startsWith(RELEASES); }

function get(url, { timeout = 20000, maxRedirects = 5, loopbackOrigin, maxBytes = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error("bad update URL")); return; }
    if (loopbackOrigin === undefined) loopbackOrigin = isLoopbackHttp(u);   // decided ONCE, by the URL we were handed
    // Every hop gets the same check (a redirect is a new URL), carrying the origin flag: no hop may downgrade to http,
    // and no https chain may land on a loopback http URL.
    if (!schemeOk(u, loopbackOrigin)) { reject(new Error("refusing a non-https update URL: " + u.protocol + "//" + u.hostname)); return; }
    const mod = u.protocol === "http:" ? http : https;
    const req = mod.get(u, { headers: { "User-Agent": "minimaDesk/" + app.getVersion(), Accept: "*/*" }, timeout }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch (e) { reject(new Error("bad redirect from the update host")); return; }
        get(next, { timeout, maxRedirects: maxRedirects - 1, loopbackOrigin, maxBytes }).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error("HTTP " + res.statusCode)); return; }
      const chunks = []; let got = 0;
      res.on("data", c => {
        got += c.length;
        if (maxBytes > 0 && got > maxBytes) { req.destroy(new Error("larger than the feed says - refused")); return; }
        chunks.push(c);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

/** Read the feed and remember what it says. Never throws; the reason lands in status.error. */
async function check() {
  try {
    const url = feedUrl();
    const u = new URL(url);
    const loopbackOrigin = isLoopbackHttp(u);
    if (!schemeOk(u, loopbackOrigin)) throw new Error("the update feed must be https");
    const body = JSON.parse((await get(url, { maxBytes: FEED_MAX_BYTES })).toString("utf8"));
    const p = (body.platforms || {})[platformKey()] || {};
    const newer = cmpVersion(body.version, app.getVersion()) > 0;
    // Every condition the download enforces is enforced HERE too: an update download() would refuse is not an
    // available update, and must not light the Update pill. A newer row that is held back says why (status.note).
    const sha256 = String(p.sha256 || "").toLowerCase(), size = Number(p.size || 0);
    let fileUrl = null;
    try { fileUrl = p.file ? new URL(String(p.file)) : null; } catch (e) { fileUrl = null; }
    const own = !!fileUrl && OWN_INSTALLER.test(path.basename(fileUrl.pathname));
    const held = [];
    if (!fileUrl) held.push(p.file ? "its file URL is not valid" : "it lists no file for " + platformKey());
    else if (!own) held.push("its file is not a minimaDesk installer: " + String(p.file));
    else if (!fileAllowed(fileUrl, loopbackOrigin)) held.push("its file is not a minimaDesk GitHub release asset: " + String(p.file));
    if (!/^[0-9a-f]{64}$/.test(sha256)) held.push("it carries no sha256");
    if (size > DOWNLOAD_MAX_BYTES) held.push("its size is over 1 GB");
    // A file that is not this app's installer is cleared, not kept, so nothing downstream can reach it.
    status = { checkedAt: Date.now(), feedLoopback: own && loopbackOrigin, available: newer && held.length === 0,
               note: newer && held.length ? "minimaDesk " + String(body.version) + " is published but not offered: " + held.join("; ") + "." : "",
               version: String(body.version || ""), notes: String(body.notes || ""), date: String(body.date || ""),
               file: own ? String(p.file) : "", sha256: own ? sha256 : "", size: own ? size : 0, error: "",
               downloaded: status.downloaded && status.version === body.version ? status.downloaded : "" };
  } catch (e) {
    status = Object.assign({}, status, { checkedAt: Date.now(), error: (e && e.message) || String(e) });
  }
  return status;
}

/** Download the platform file to ~/Downloads, verify sha256 + size, reveal it. Returns the path. */
async function download() {
  if (!status.available || !status.file) throw new Error("no update to download");
  const u = new URL(status.file);
  const loopbackOrigin = !!status.feedLoopback;   // what the CHECK saw — never the config read again
  if (!fileAllowed(u, loopbackOrigin)) throw new Error("refusing a non-https download, or one that is not a minimaDesk release asset");
  // The hash is MANDATORY: the Windows .exe and Linux .AppImage are unsigned, so it is the only check they get.
  if (!/^[0-9a-f]{64}$/.test(status.sha256)) throw new Error("the feed carries no sha256 for this platform — refusing to download");
  const buf = await get(status.file, { timeout: 15 * 60_000, loopbackOrigin, maxBytes: status.size > 0 ? Math.min(status.size, DOWNLOAD_MAX_BYTES) : DOWNLOAD_MAX_BYTES });
  const got = crypto.createHash("sha256").update(buf).digest("hex");
  if (got !== status.sha256) throw new Error("sha256 mismatch — the download does not match the feed; not saved");
  if (status.size > 0 && buf.length !== status.size) throw new Error("size mismatch — the download does not match the feed; not saved");
  const dir = app.getPath("downloads");
  fs.mkdirSync(dir, { recursive: true });
  const name = path.basename(u.pathname) || ("minimaDesk-" + status.version);
  const dest = path.join(dir, name);
  fs.writeFileSync(dest + ".part", buf);
  fs.renameSync(dest + ".part", dest);
  status.downloaded = dest;
  shell.showItemInFolder(dest);   // revealed, not opened: the user installs it like a fresh download
  return dest;
}

function start() {
  if (timer) return;
  setTimeout(() => check().catch(() => {}), 8000);
  timer = setInterval(() => check().catch(() => {}), CHECK_EVERY_MS);
  if (timer.unref) timer.unref();
}
function current() { return Object.assign({ feed: feedUrl(), platform: platformKey(), running: app.getVersion() }, status); }

module.exports = { check, download, start, current, cmpVersion, DEFAULT_FEED };
