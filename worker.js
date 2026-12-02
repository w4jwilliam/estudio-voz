// worker.js — roda o processamento pesado fora da tela (não trava o app)
import { detectKey, autotune, master, encodeWav } from './dsp.js';

self.onmessage = (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'key') {
      const key = detectKey(e.data.channels, e.data.sr);
      self.postMessage({ id, key });
    } else if (cmd === 'autotune') {
      const out = autotune(e.data.mono, e.data.sr, e.data.opts);
      self.postMessage({ id, out }, [out.buffer]);
    } else if (cmd === 'master') {
      const { channels, sr, opts } = e.data;
      const info = opts ? master(channels, sr, opts) : null;
      const wav = encodeWav(channels, sr);
      self.postMessage({ id, wav, info }, [wav]);
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
