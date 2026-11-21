// 0.7.97: the classic node jar is the fork-built Minima 1.0.49.4 pinned by version + sha256 in package.json,
// fetched by scripts/fetch-jar.sh from the eurobuddha/Minima release, checked against the pin, never patched.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ROOT = path.join(__dirname, '..');
const PKG = require(path.join(ROOT, 'package.json'));
const FETCH = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-jar.sh'), 'utf8');

test('package.json pins the classic jar by version and sha256', () => {
  assert.equal(PKG.minimaJar, '1.0.49.4-euro4');
  assert.match(PKG.minimaJarSha256, /^[0-9a-f]{64}$/);
  assert.equal(PKG.minimaJarSha256, 'd4ea7d38891165018e29c5e2d7176637984afb96bd03dd3cd4a15fe4abe40b53');
});

test('fetch-jar.sh downloads the pinned release asset, refuses any other bytes, and patches nothing', () => {
  assert.match(FETCH, /releases\/download\/v\$VER\/minima-\$VER-classic\.jar/);
  assert.match(FETCH, /minimaJarSha256/);
  assert.match(FETCH, /\[ "\$GOT" = "\$PIN" \] \|\| \{ echo "FAIL/);
  assert.doesNotMatch(FETCH, /^[^#\n]*(patch-jar|minima-global\/Minima\/raw)/m);   // no command line runs either
  assert.equal(fs.existsSync(path.join(ROOT, 'scripts', 'patch-jar.py')), false);
});

test('a staged resources/minima.jar is the pinned one', (t) => {
  const jar = path.join(ROOT, 'resources', 'minima.jar');
  if (!fs.existsSync(jar)) return t.skip('no resources/minima.jar staged');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(jar)).digest('hex'), PKG.minimaJarSha256);
});
