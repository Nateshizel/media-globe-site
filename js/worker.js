// Reads export files off the main thread so the page stays responsive on big Takeouts.
importScripts('ingest.js');
self.onmessage = async e => {
  try {
    const res = await self.MGIngest.ingest(e.data.files, msg => self.postMessage({ type: 'log', msg }));
    self.postMessage({ type: 'done', res });
  } catch (err) {
    self.postMessage({ type: 'error', msg: String(err && err.message || err) });
  }
};
