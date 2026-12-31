#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
BLOOD="${BLOOD:-$HOME/.blood/toolchains/v0.0.27/blood}"
if [ -z "${BLOOD_WASM_LD:-}" ] && ! command -v wasm-ld >/dev/null && command -v rustc >/dev/null; then
    linker="$(rustc --print target-libdir)/../bin/gcc-ld/wasm-ld"
    if [ -x "$linker" ]; then export BLOOD_WASM_LD="$linker"; fi
fi

# Keep C exports and FFI permissions out of the native HTTP package.
mkdir -p .scratch
stage=$(mktemp -d "$PWD/.scratch/wasm.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cp src/ipa_loader.blood src/arm64_emu.blood src/swift_*.blood "$stage/"
sed -E 's/^pub fn ([a-z0-9_]+_json)\(/@export("\1") pub fn \1(/' src/wasm_entry.blood > "$stage/main.blood"
cat > "$stage/package.blood" <<'PACKAGE'
Package {
    name: "wasm_entry"
    version: "0.1.0"
    ffi: Ffi { symbols: ["compile_json", "transpile_json", "dispatch_action_json", "inspect_ipa_json", "run_arm64_macho_json", "run_arm64_sensor_json"] }
}
PACKAGE
(cd "$stage" && "$BLOOD" build --target wasm32-unknown-unknown --emit cdylib --opt s -o ios_canvas.wasm)
if [ "$(wc -c < "$stage/ios_canvas.wasm")" -ge 2000000 ]; then
    echo "ios_canvas.wasm exceeds the size budget" >&2
    exit 1
fi
mv "$stage/ios_canvas.wasm" web/ios_canvas.wasm
wc -c web/ios_canvas.wasm
chmod 644 web/ios_canvas.wasm
# Keep file:// usable without a fetch or an external script loader.
python3 - <<'PY'
import base64, gzip, pathlib, re
runtime = pathlib.Path("web/sqlite-runtime.js")
blob = pathlib.Path("web/ios_canvas.wasm").read_bytes()
encoded = base64.b64encode(gzip.compress(blob, mtime=0)).decode("ascii")
updated, n = re.subn(r'const bloodGzip = "[^"]*";', f'const bloodGzip = "{encoded}";', runtime.read_text())
if n != 1:
    raise SystemExit("Missing unique Blood payload in sqlite-runtime.js")
runtime.write_text(updated)
PY
