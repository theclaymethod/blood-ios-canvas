#!/bin/sh
# The official kernel includes the BusyBox initramfs. No separate distro required.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .scratch
stage=$(mktemp -d .scratch/unkernel.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
curl -fSL --retry 3 https://registry.npmjs.org/unkernel/-/unkernel-0.3.0-261211-8c60aa6.tgz -o "$stage/sdk.tgz"
echo "8171889657a74a951d824f1bc9ab8b0347b3f124aa313a3cf4f6acd64ec75a74  $stage/sdk.tgz" | shasum -a 256 -c -
tar -xzf "$stage/sdk.tgz" -C "$stage" package/dist/web.mjs package/dist/_chunks/core.mjs package/dist/unkernel.wasm package/LICENSE package/LICENSE-MIT package/THIRD-PARTY.md
mkdir -p .scratch/unkernel-cache/_chunks
cp -R "$stage/package/dist/" .scratch/unkernel-cache/
cp "$stage/package/"*.md "$stage/package/"LICENSE* .scratch/unkernel-cache/
