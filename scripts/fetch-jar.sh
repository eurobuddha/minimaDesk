#!/usr/bin/env bash
# Fetch the classic Minima node jar (has MDS + Maxima) into resources/minima.jar.
#
# Since 0.7.97 (owner, 21 Nov 2026) minimaDesk runs the FORK-BUILT classic jar: Minima 1.0.49.4 with the
# 21 Nov 2026 security fixes (command injection, RPC hardening, non-admin gate; the balance fix is in it too),
# built from eurobuddha/Minima branch security/cmd-inject-2026-11-21-classic. It replaces "official jar +
# scripts/patch-jar.py" (that patched one class; the fixes touch 46 source files).
#
# The jar is a release asset of eurobuddha/Minima, pinned by version AND sha256 in package.json
# ("minimaJar" / "minimaJarSha256"). The pin is the only check with authority: a download that differs is
# refused, and nothing is patched or rebuilt here.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p resources
JAR=resources/minima.jar
sha_of() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi; }
VER="$(node -p "require('./package.json').minimaJar || ''")"
PIN="$(node -p "require('./package.json').minimaJarSha256 || ''")"
[ -n "$VER" ] || { echo "FAIL: package.json has no minimaJar version"; exit 1; }
echo "$PIN" | grep -qE '^[0-9a-f]{64}$' || { echo "FAIL: package.json minimaJarSha256 is not a sha256"; exit 1; }
if [ -f "$JAR" ] && [ "$(sha_of "$JAR")" = "$PIN" ]; then
  echo "$JAR already is the pinned $VER jar - keeping it"
else
  URL="https://github.com/eurobuddha/Minima/releases/download/v$VER/minima-$VER-classic.jar"
  TMP="$(mktemp -d)"
  echo "fetching $URL"
  curl -fSL -o "$TMP/minima.jar" "$URL"
  GOT="$(sha_of "$TMP/minima.jar")"
  [ "$GOT" = "$PIN" ] || { echo "FAIL: $URL sha256 $GOT does not match package.json minimaJarSha256 $PIN"; rm -rf "$TMP"; exit 1; }
  mv "$TMP/minima.jar" "$JAR"; rm -rf "$TMP"
fi
echo "verifying it has MDS + Maxima…"
MX=$(unzip -l "$JAR" | grep -c 'system/network/maxima/' || true)
MDS=$(unzip -l "$JAR" | grep -c 'system/mds/' || true)
echo "maxima classes=$MX  mds classes=$MDS"
[ "$MX" -gt 0 ] && [ "$MDS" -gt 0 ] && echo "OK — $JAR = minima $VER sha256 $PIN" || { echo "WRONG JAR (missing MDS/Maxima)"; exit 1; }
