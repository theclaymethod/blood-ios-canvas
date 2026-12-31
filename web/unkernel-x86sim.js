(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const command = el('command'), serial = el('serial'), message = el('mount-message');
  const picker = el('mount-file'), choose = el('choose-file'), drop = el('drop-files');
  let vm, starting = false, importing = false, mounted = false;

  async function storage() {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('ios-mounts', { create: true });
  }

  // 9p reads slices on demand. Never copy a multi-GB Apple image into guest RAM.
  function files(dir, FsError) {
    async function lookup(path) {
      if (!/^\/[^/]+$/.test(path)) throw new FsError('ENOENT');
      try {
        return await (await dir.getFileHandle(path.slice(1))).getFile();
      } catch (err) {
        if (err.name === 'NotFoundError') throw new FsError('ENOENT');
        throw err;
      }
    }
    return {
      async getattr(path) {
        if (path === '/') return { type: 'dir', mode: 0o555 };
        const file = await lookup(path);
        return { type: 'file', mode: 0o444, size: file.size, mtimeMs: file.lastModified };
      },
      async readdir() {
        const entries = [];
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === 'file') entries.push({ name, type: 'file' });
        }
        return entries;
      },
      async open(path) {
        const file = await lookup(path);
        return {
          async read(offset, length) {
            return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
          }
        };
      }
    };
  }

  function enableShell(enabled) {
    command.disabled = el('interrupt').disabled = el('shell-command').querySelector('button').disabled = !enabled;
  }

  function stopped(reason) {
    vm = null;
    mounted = false;
    enableShell(false);
    el('boot-message').textContent = reason;
    el('retry-linux').hidden = false;
  }

  window.openLinuxConsole = async () => {
    if (vm || starting) return;
    starting = true;
    el('retry-linux').hidden = true;
    const status = el('boot-message');
    status.textContent = 'Starting Linux…';
    serial.textContent = '';
    try {
      if (!crossOriginIsolated || !window.SharedArrayBuffer)
        throw Error('Open the canvas through ios_canvas on localhost with cross-origin isolation enabled.');
      const { createKernel, FsError } = await import('/unkernel-assets/web.mjs');
      const decoder = new TextDecoder();
      let buffer = '', frame;
      function onOutput(bytes) {
        buffer = (buffer + decoder.decode(bytes, { stream: true })).slice(-100000);
        if (!frame) frame = requestAnimationFrame(() => {
          frame = null;
          serial.textContent = buffer.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '');
          serial.scrollTop = serial.scrollHeight;
        });
      }
      const kernel = await createKernel({ worker: true, onOutput });
      vm = kernel;
      el('clear-linux').onclick = () => { buffer = serial.textContent = ''; };
      kernel.exited.then(exit => stopped('Linux stopped (' + exit.kind + ').'), err => stopped(err.message));
      status.textContent = '';
      enableShell(true);
      kernel.write('uname -a\n');
      try {
        await kernel.mount('/mnt/ios', files(await storage(), FsError), { readOnly: true });
        mounted = vm === kernel;
      } catch (err) {
        status.textContent = 'Linux mount unavailable. ' + err.message;
      }
    } catch (err) {
      stopped(err.message + ' Run ./scripts/fetch-unkernel.sh and retry.');
    } finally {
      starting = false;
    }
  };

  el('retry-linux').onclick = window.openLinuxConsole;
  el('interrupt').onclick = () => vm?.write('\x03');
  el('shell-command').onsubmit = event => {
    event.preventDefault();
    if (!vm) return;
    vm.write(command.value + '\n');
    command.value = '';
    command.focus();
  };

  async function inspect(file) {
    if (/\.(simruntime|dmg|ipsw|img|zip)$/i.test(file.name)) {
      return 'Stored as an image. x86Sim cannot start on this guest.';
    }
    if (file.size > 128 * 1024 * 1024) return 'File exceeds the 128 MiB browser inspection limit.';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const lines = [];
    if (/\.ipa$/i.test(file.name)) {
      const app = await window.IosCanvasOPFS.inspectIpa(bytes);
      if (!app.ok) return app.error;
      lines.push(app.info.CFBundleIdentifier || app.info.CFBundleExecutable,
        'ARM64 · ' + app.macho.text_size + ' bytes of code', ...app.macho.frameworks.slice(0, 10));
      el('inspection').textContent = lines.join('\n');
    }
    const run = await window.IosCanvasOPFS.runArm64(bytes, 100000);
    if (run.steps != null) lines.push(run.steps + ' instructions');
    lines.push(run.ok ? 'Exit code ' + run.exit_code : run.error);
    if (run.stdout) lines.push(run.stdout);
    return lines.join('\n');
  }

  async function add(file) {
    if (!file || importing) return;
    importing = choose.disabled = true;
    el('inspection').textContent = '';
    message.textContent = 'Saving ' + file.name + '…';
    try {
      const dir = await storage();
      let existing;
      try { existing = await dir.getFileHandle(file.name); }
      catch (err) { if (err.name !== 'NotFoundError') throw err; }
      if (existing && !confirm('Replace the saved copy of ' + file.name + '?')) {
        message.textContent = 'Kept the saved copy.';
        return;
      }
      const handle = existing || await dir.getFileHandle(file.name, { create: true });
      try {
        await file.stream().pipeTo(await handle.createWritable());
      } catch (err) {
        if (!existing) await dir.removeEntry(file.name);
        throw err;
      }
      message.textContent = (mounted ? '/mnt/ios/' : 'Saved in OPFS · ') + file.name;
      el('inspection').textContent = await inspect(await handle.getFile());
    } catch (err) {
      el('inspection').textContent = err.message;
      if (message.textContent.startsWith('Saving ')) message.textContent = 'Could not save file.';
    } finally {
      importing = choose.disabled = false;
      picker.value = '';
    }
  }

  choose.onclick = () => picker.click();
  picker.onchange = () => add(picker.files[0]);
  drop.ondragover = event => event.preventDefault();
  drop.ondrop = event => {
    event.preventDefault();
    if (event.dataTransfer.items[0]?.webkitGetAsEntry?.()?.isDirectory) {
      message.textContent = 'Choose a runtime image file. Folder bundles are unsupported.';
      return;
    }
    add(event.dataTransfer.files[0]);
  };
})();
