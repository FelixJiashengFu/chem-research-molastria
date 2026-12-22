/* A parser or a large temperature scan can be cancelled by terminating this local worker. */
'use strict';
importScripts('code-core.js', 'thermo-core.js', 'ensemble-core.js');
self.onmessage = async ({ data }) => {
  const E = self.MolAstriaEnsemble;
  try {
    const result = data.files ? await E.readBlobs(data.files) : E.calculate(data.entries, data.options);
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: { code: e.code || 'file', file: e.file || '' } });
  }
};
