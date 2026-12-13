// The worker only sees UTF-8 messages and a copy of the pinned WASM. No server or local installation.
// A blob worker also runs from the offline HTML (srcdoc) and the Tauri asset protocol.
(function () {
  'use strict';

  function compute() {
    let engine;
    const encoder = new TextEncoder(),
      decoder = new TextDecoder();
    self.onmessage = async ({ data }) => {
      try {
        if (data.wasm) {
          const bytes = Uint8Array.from(atob(data.wasm), (c) => c.charCodeAt(0));
          const { instance } = await WebAssembly.instantiate(bytes);
          engine = instance.exports;
        }
        const input = encoder.encode(JSON.stringify(data.request));
        const ptr = engine.prepare(input.length);
        if (!ptr) return self.postMessage({ error: 'Input exceeds worker memory limit' });
        new Uint8Array(engine.memory.buffer, ptr, input.length).set(input);
        const n = engine.run();
        const result = new Uint8Array(engine.memory.buffer, engine.output(), n);
        self.postMessage(JSON.parse(decoder.decode(result)));
      } catch (err) {
        self.postMessage({ fatal: String(err) });
      }
    };
  }

  window.DanceRuntime = function () {
    let worker, pending, timer;
    function stop(reason) {
      clearTimeout(timer);
      if (worker) worker.terminate();
      worker = null;
      if (pending) pending.reject(new Error(reason || 'Stopped'));
      pending = null;
    }
    function create() {
      const url = URL.createObjectURL(
        new Blob(['(' + compute.toString() + ')()'], { type: 'text/javascript' }),
      );
      try {
        worker = new Worker(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      worker.onerror = (e) => stop(e.message || 'Worker error');
      worker.onmessage = ({ data }) => {
        if (data.fatal) return stop(data.fatal);
        clearTimeout(timer);
        const job = pending;
        pending = null;
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data);
      };
    }
    function send(request) {
      if (pending) return Promise.reject(new Error('Worker busy'));
      const wasm = worker ? null : window.DanceWasm;
      if (!worker) create();
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        timer = setTimeout(() => stop('Timed out. Reset to reload.'), 30000);
        worker.postMessage({ request, wasm });
      });
    }
    return { send, stop };
  };
})();
