// Load as a classic script beside ios_canvas.wasm. Snapshots are JSON values,
// Uint8Arrays or ArrayBuffers. Keep the same encoding in both storage engines.
(() => {
  "use strict";
  const wasmURL = new URL("ios_canvas.wasm", document.currentScript?.src || document.baseURI);
  const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
  function key(name) {
    if (typeof name !== "string" || !name || encodeURIComponent(name).length > 220)
      throw new TypeError("Expected a nonempty snapshot name of at most 220 encoded bytes");
    return "s-" + encodeURIComponent(name);
  }
  function pack(value) {
    if (value instanceof Uint8Array) return new Blob([new Uint8Array([1]), value]);
    if (value instanceof ArrayBuffer) return new Blob([new Uint8Array([2]), value]);
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError("Expected JSON or binary snapshot");
    return new Blob([new Uint8Array([0]), json]);
  }
  async function unpack(blob) {
    if (!blob) return undefined;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    switch (bytes[0]) {
      case 0: return JSON.parse(decoder.decode(bytes.subarray(1)));
      case 1: return bytes.subarray(1);
      case 2: return bytes.buffer.slice(1);
      default: throw new Error("Invalid snapshot encoding");
    }
  }
  async function opfs() {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("ios-canvas-v1", { create: true });
    if (!globalThis.FileSystemFileHandle?.prototype.createWritable) throw Error("OPFS writes unavailable");
    return {
      async put(k, blob) {
        const handle = await dir.getFileHandle(k, { create: true });
        const stream = await handle.createWritable();
        await stream.write(blob);
        await stream.close();
      },
      async get(k) {
        try { return await (await dir.getFileHandle(k)).getFile(); }
        catch (e) { if (e.name !== "NotFoundError") throw e; }
      },
      async keys() {
        const names = [];
        for await (const [k, handle] of dir.entries()) if (handle.kind === "file") names.push(k);
        return names;
      },
      async remove(k) {
        try { await dir.removeEntry(k); }
        catch (e) { if (e.name !== "NotFoundError") throw e; }
      }
    };
  }
  function indexed() {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("ios-canvas-snapshots", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("snapshots");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        function run(mode, action) {
          return new Promise((done, fail) => {
            const tx = db.transaction("snapshots", mode);
            const request = action(tx.objectStore("snapshots"));
            tx.oncomplete = () => done(request.result);
            tx.onabort = () => fail(tx.error);
          });
        }
        resolve({
          put: (k, blob) => run("readwrite", s => s.put(blob, k)),
          get: k => run("readonly", s => s.get(k)),
          keys: () => run("readonly", s => s.getAllKeys()),
          remove: k => run("readwrite", s => s.delete(k))
        });
      };
    });
  }
  let backend, compiled;
  const storage = () => backend ??= opfs().catch(indexed);
  async function invoke(name, bytes, ...args) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected Uint8Array");
    const module = await (compiled ??= fetch(wasmURL).then(async r => {
      if (!r.ok) throw Error("Cannot load ios_canvas.wasm (" + r.status + ")");
      return WebAssembly.compile(await r.arrayBuffer());
    }));
    const e = new WebAssembly.Instance(module).exports;
    e.__wasm_call_ctors?.();
    const p = e.blood_alloc(bytes.length || 1, 16) >>> 0;
    if (!p) throw Error("Cannot allocate Blood input");
    new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
    for (let size = 65536;;) {
      const out = e.blood_alloc(size, 16) >>> 0;
      if (!out) throw Error("Cannot allocate Blood output");
      const start = performance.now();
      const len = e[name](p, bytes.length, ...args, out, size) >>> 0;
      const ms = performance.now() - start;
      if (len <= size) {
        const result = JSON.parse(decoder.decode(new Uint8Array(e.memory.buffer, out, len)));
        if (result.steps && ms > 0) result.mips = result.steps / (1000 * ms);
        return result;
      }
      e.blood_free(out, size);
      size = len;
    }
  }

  // MH_EXECUTE, one __TEXT,__text section and LC_MAIN. Instructions assembled
  // with clang -target arm64-apple-ios15. The guest writes "fib\n" and exits F(20).
  function fibonacci() {
    const words = [
      0xd2800280, 0x9400000a, 0xaa0003f3, 0xd2800020, 0x10000261, 0xd2800082,
      0xd2800090, 0xd4001001, 0xaa1303e0, 0xd2800030, 0xd4001001, 0xa9bf7bfd,
      0x910003fd, 0xd2800001, 0xd2800022, 0x8b020023, 0xaa0203e1, 0xaa0303e2,
      0xf1000400, 0x54ffff81, 0xaa0103e0, 0xa8c17bfd, 0xd65f03c0, 0x0a626966
    ];
    const offset = 208, bytes = new Uint8Array(offset + words.length * 4);
    const view = new DataView(bytes.buffer);
    const write = (p, values) => values.forEach((v, i) => view.setUint32(p + i * 4, v, true));
    write(0, [0xfeedfacf, 0x0100000c, 0, 2, 2, 176, 0, 0, 25, 152]);
    bytes.set(encoder.encode("__TEXT"), 40);
    write(56, [0, 1, 16384, 0, 0, 0, bytes.length, 0, 7, 5, 1, 0]);
    bytes.set(encoder.encode("__text"), 104);
    bytes.set(encoder.encode("__TEXT"), 120);
    write(136, [offset, 1, words.length * 4, 0, offset, 2]);
    write(184, [0x80000028, 24, offset, 0, 0, 0]);
    write(offset, words);
    return bytes;
  }
  window.IosCanvasOPFS = {
    async saveSnapshot(name, payload) {
      const k = key(name), blob = pack(payload);
      await (await storage()).put(k, blob);
    },
    async loadSnapshot(name) { return unpack(await (await storage()).get(key(name))); },
    async listSnapshots() {
      return (await (await storage()).keys()).filter(k => k.startsWith("s-"))
        .map(k => decodeURIComponent(k.slice(2))).sort();
    },
    async deleteSnapshot(name) { await (await storage()).remove(key(name)); },
    inspectIpa: bytes => invoke("inspect_ipa_json", bytes),
    // Pass DeviceMotionEvent.acceleration.x in m/s² when available.
    runArm64(bytes, maxSteps, accelerationX) {
      if (!Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new RangeError("Expected nonnegative integer step limit");
      if (accelerationX == null) return invoke("run_arm64_macho_json", bytes, BigInt(maxSteps));
      const sample = BigInt(Math.round(accelerationX * 1e6));
      return invoke("run_arm64_sensor_json", bytes, BigInt(maxSteps), sample);
    },
    runArm64Sample: () => invoke("run_arm64_macho_json", fibonacci(), 500n)
  };
})();
