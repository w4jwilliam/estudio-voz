// dsp.js — núcleo de áudio do Estúdio de Voz
// Detecção de tom (Krumhansl), detecção de pitch (YIN via FFT),
// autotune (TD-PSOLA), medição de loudness (LUFS) e limitador.
// Funciona no navegador e no Node (funções puras sobre Float32Array).

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_PT = ['Dó', 'Dó#', 'Ré', 'Ré#', 'Mi', 'Fá', 'Fá#', 'Sol', 'Sol#', 'Lá', 'Lá#', 'Si'];

// ---------- FFT (radix-2, in-place) ----------
function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// ---------- utilidades ----------
export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const n = channels[0].length, out = new Float32Array(n), k = 1 / channels.length;
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] * k;
  return out;
}

function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
function lowpassCoefs(fc, sr, q = Math.SQRT1_2) {
  const w = 2 * Math.PI * fc / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
  return [(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - al) / a0];
}

// Reamostra (com filtro anti-aliasing simples) para a taxa alvo
export function resample(x, srIn, srOut) {
  if (srIn === srOut) return x;
  let y = x;
  if (srOut < srIn) {
    const c = lowpassCoefs(srOut * 0.45, srIn);
    y = biquad(biquad(x, ...c), ...c);
  }
  const n = Math.floor(y.length * srOut / srIn), out = new Float32Array(n), r = srIn / srOut;
  for (let i = 0; i < n; i++) {
    const p = i * r, i0 = Math.floor(p), f = p - i0;
    out[i] = y[i0] * (1 - f) + (y[i0 + 1] ?? 0) * f;
  }
  return out;
}

// ---------- detecção de tom ----------
// Perfis de Krumhansl-Kessler
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return num / Math.sqrt(da * db || 1);
}

export function chromagram(mono, sr) {
  const SR = 11025, x = resample(mono, sr, SR);
  const N = 8192, hop = 4096, chroma = new Float64Array(12), bass = new Float64Array(12);
  const re = new Float64Array(N), im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  // mapeia bins → classe de nota (65 Hz a 2 kHz)
  const binPc = new Int8Array(N / 2).fill(-1), isBass = new Uint8Array(N / 2);
  for (let k = 1; k < N / 2; k++) {
    const f = k * SR / N;
    if (f < 65 || f > 2000) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    if (Math.abs(midi - Math.round(midi)) > 0.4) continue;
    binPc[k] = ((Math.round(midi) % 12) + 12) % 12;
    isBass[k] = f < 160 ? 1 : 0;
  }
  for (let s = 0; s + N <= x.length; s += hop) {
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const frame = new Float64Array(12), bf = new Float64Array(12); let tot = 0, btot = 0;
    for (let k = 1; k < N / 2; k++) {
      const pc = binPc[k]; if (pc < 0) continue;
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      frame[pc] += m; tot += m;
      if (isBass[k]) { bf[pc] += m; btot += m; }
    }
    if (tot < 1e-6) continue;
    // normaliza por quadro e comprime (evita que uma nota forte domine)
    for (let p = 0; p < 12; p++) chroma[p] += Math.sqrt(frame[p] / tot);
    if (btot > 1e-6) for (let p = 0; p < 12; p++) bass[p] += bf[p] / btot;
  }
  chroma.bass = bass;
  return chroma;
}

// Retorna {tonic, mode, name, confidence, ranking}
export function detectKey(channels, sr) {
  const chroma = chromagram(toMono(channels), sr);
  // o baixo costuma ficar na tônica: ajuda a separar Lá menor de Dó maior
  const bs = chroma.bass, bmax = Math.max(...bs) || 1;
  const results = [];
  for (let t = 0; t < 12; t++) {
    for (const [mode, prof] of [['major', MAJOR], ['minor', MINOR]]) {
      const rot = prof.map((_, i) => prof[(i - t + 12) % 12]);
      results.push({ tonic: t, mode, score: pearson(chroma, rot) + 0.25 * bs[t] / bmax });
    }
  }
  results.sort((a, b) => b.score - a.score);
  const best = results[0];
  return {
    tonic: best.tonic, mode: best.mode, name: keyName(best.tonic, best.mode),
    confidence: Math.max(0, Math.min(1, (best.score - results[1].score) * 6 + best.score * 0.5)),
    ranking: results.slice(0, 4).map(r => ({ ...r, name: keyName(r.tonic, r.mode) })),
  };
}

export function keyName(tonic, mode) {
  if (mode === 'chromatic') return 'Cromático';
  return `${NOTE_NAMES_PT[tonic]} ${mode === 'major' ? 'maior' : 'menor'} (${NOTE_NAMES[tonic]}${mode === 'minor' ? 'm' : ''})`;
}

export function scaleNotes(tonic, mode) {
  if (mode === 'chromatic') return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const steps = mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return steps.map(s => (s + tonic) % 12);
}

// ---------- detecção de pitch (YIN via FFT) ----------
// Retorna { hop (em amostras da taxa original), f0: Float32Array (0 = sem voz) }
export function trackPitch(mono, sr, { hopMs = 5, fmin = 70, fmax = 1000, threshold = 0.15 } = {}) {
  const SR = 16000, x = resample(mono, sr, SR);
  const N = 1024, W = N / 2, F = 2 * N;
  const hop = Math.round(SR * hopMs / 1000);
  const nFrames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
  const f0 = new Float32Array(nFrames);
  const tauMin = Math.floor(SR / fmax), tauMax = Math.min(W - 1, Math.ceil(SR / fmin));
  const ar = new Float64Array(F), ai = new Float64Array(F), br = new Float64Array(F), bi = new Float64Array(F);
  const sq = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sq[i + 1] = sq[i] + x[i] * x[i];
  const d = new Float64Array(tauMax + 2);
  // limiar de silêncio
  let peak = 0; for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const gate = (peak * 0.02) ** 2 * W;

  for (let fi = 0; fi < nFrames; fi++) {
    const s = fi * hop;
    const e0 = sq[s + W] - sq[s];
    if (e0 < gate) continue;
    ar.fill(0); ai.fill(0); br.fill(0); bi.fill(0);
    for (let i = 0; i < W; i++) ar[i] = x[s + i];
    for (let i = 0; i < N; i++) br[i] = x[s + i];
    fft(ar, ai); fft(br, bi);
    for (let k = 0; k < F; k++) { // conj(A) * B
      const r = ar[k] * br[k] + ai[k] * bi[k], im = ar[k] * bi[k] - ai[k] * br[k];
      ar[k] = r; ai[k] = im;
    }
    fft(ar, ai, true);
    // diferença acumulada normalizada
    let run = 0; d[0] = 1;
    let found = -1;
    for (let tau = 1; tau <= tauMax; tau++) {
      const et = sq[s + tau + W] - sq[s + tau];
      const v = e0 + et - 2 * ar[tau];
      run += v;
      d[tau] = run > 0 ? v * tau / run : 1;
    }
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < threshold) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        found = tau; break;
      }
    }
    if (found < 0) continue;
    const a = d[found - 1], b = d[found], c = d[found + 1] ?? b;
    const den = a - 2 * b + c;
    const t = den !== 0 ? found + 0.5 * (a - c) / den : found;
    f0[fi] = SR / t;
  }
  // filtro de mediana (remove saltos de oitava isolados)
  const out = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    if (!f0[i]) continue;
    const w = [];
    for (let j = i - 2; j <= i + 2; j++) if (f0[j]) w.push(f0[j]);
    w.sort((p, q) => p - q);
    out[i] = w[w.length >> 1];
  }
  return { hop: hop * sr / SR, frameCenter: (N / 2) * sr / SR, f0: out };
}

// ---------- autotune (TD-PSOLA) ----------
// opts: { tonic, mode, speed (ms, 0 = robótico), strength (0..1) }
export function autotune(mono, sr, { tonic = 0, mode = 'major', speed = 20, strength = 1 } = {}) {
  const { hop, frameCenter, f0 } = trackPitch(mono, sr);
  const scale = new Set(scaleNotes(tonic, mode));
  const n = f0.length;

  // 1) nota alvo por quadro (com histerese) e razão de correção suavizada
  const ratio = new Float32Array(n).fill(1);
  let curNote = null, r = 1;
  const alpha = speed <= 0 ? 1 : 1 - Math.exp(-(hop / sr * 1000) / speed);
  for (let i = 0; i < n; i++) {
    const f = f0[i];
    if (!f) { curNote = null; r = 1; continue; }
    const midi = 69 + 12 * Math.log2(f / 440);
    if (curNote === null || Math.abs(midi - curNote) > 0.7) {
      let best = null, bd = 99;
      for (let m = Math.floor(midi) - 2; m <= Math.ceil(midi) + 2; m++) {
        if (!scale.has(((m % 12) + 12) % 12)) continue;
        const dd = Math.abs(m - midi);
        if (dd < bd) { bd = dd; best = m; }
      }
      curNote = best;
    }
    const target = Math.pow(2, ((curNote - midi) * strength) / 12);
    r = curNote === null ? 1 : (r === 1 && i > 0 && !f0[i - 1] ? target : r + alpha * (target - r));
    ratio[i] = r;
  }
  const frameAt = t => Math.min(n - 1, Math.max(0, Math.round((t - frameCenter) / hop)));

  // 2) marcas de análise (síncronas ao pitch nas partes com voz)
  const marks = [], periods = [], voiced = [];
  const unv = Math.round(sr * 0.008);
  let t = 0, prevVoiced = false;
  while (t < mono.length) {
    const fi = frameAt(t), f = f0[fi];
    if (f) {
      const P = sr / f;
      if (!prevVoiced) { // alinha no pico mais próximo ao entrar em trecho com voz
        let bi = t, bv = -1;
        for (let k = Math.floor(t); k < Math.min(mono.length, t + P); k++) {
          const v = Math.abs(mono[k]); if (v > bv) { bv = v; bi = k; }
        }
        t = bi;
      }
      marks.push(t); periods.push(P); voiced.push(fi);
      t += P; prevVoiced = true;
    } else {
      marks.push(t); periods.push(unv); voiced.push(-1);
      t += unv; prevVoiced = false;
    }
  }

  // 3) síntese por sobreposição
  const out = new Float32Array(mono.length), wsum = new Float32Array(mono.length);
  let ts = 0, mi = 0;
  while (ts < mono.length && marks.length) {
    while (mi + 1 < marks.length && Math.abs(marks[mi + 1] - ts) <= Math.abs(marks[mi] - ts)) mi++;
    const ta = marks[mi], P = periods[mi];
    const rr = voiced[mi] >= 0 ? ratio[voiced[mi]] : 1;
    const L = Math.max(2, Math.round(P));
    const tsi = Math.round(ts), tai = Math.round(ta);
    for (let k = -L; k <= L; k++) {
      const o = tsi + k, s = tai + k;
      if (o < 0 || o >= out.length || s < 0 || s >= mono.length) continue;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * k / L);
      out[o] += mono[s] * w; wsum[o] += w;
    }
    ts += P / rr;
  }
  for (let i = 0; i < out.length; i++) out[i] /= Math.max(wsum[i], 0.6);
  return out;
}

// ---------- loudness (ITU-R BS.1770, LUFS integrado) ----------
function kWeight(x, sr) {
  // high shelf (+4 dB @ 1.5 kHz) + high-pass (38 Hz), como no pyloudnorm
  const shelf = (() => {
    const G = 4, fc = 1500, Q = Math.SQRT1_2, A = Math.pow(10, G / 40);
    const w = 2 * Math.PI * fc / sr, al = Math.sin(w) / (2 * Q), c = Math.cos(w), sA = 2 * Math.sqrt(A) * al;
    const a0 = (A + 1) - (A - 1) * c + sA;
    return [A * ((A + 1) + (A - 1) * c + sA) / a0, -2 * A * ((A - 1) + (A + 1) * c) / a0,
      A * ((A + 1) + (A - 1) * c - sA) / a0, 2 * ((A - 1) - (A + 1) * c) / a0, ((A + 1) - (A - 1) * c - sA) / a0];
  })();
  const hp = (() => {
    const fc = 38, Q = 0.5, w = 2 * Math.PI * fc / sr, al = Math.sin(w) / (2 * Q), c = Math.cos(w), a0 = 1 + al;
    return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0];
  })();
  return biquad(biquad(x, ...shelf), ...hp);
}

export function measureLUFS(channels, sr) {
  const k = channels.map(ch => kWeight(ch, sr));
  const block = Math.round(0.4 * sr), step = Math.round(0.1 * sr);
  const z = [];
  for (let s = 0; s + block <= k[0].length; s += step) {
    let sum = 0;
    for (const ch of k) { let e = 0; for (let i = s; i < s + block; i++) e += ch[i] * ch[i]; sum += e / block; }
    z.push(sum);
  }
  const lk = v => -0.691 + 10 * Math.log10(v || 1e-12);
  const abs = z.filter(v => lk(v) > -70);
  if (!abs.length) return -70;
  const rel = lk(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const g = abs.filter(v => lk(v) > rel);
  return lk(g.reduce((a, b) => a + b, 0) / g.length);
}

// ---------- limitador com lookahead ----------
export function limit(channels, sr, { ceilingDb = -1, lookaheadMs = 5, releaseMs = 80 } = {}) {
  const ceil = Math.pow(10, ceilingDb / 20), n = channels[0].length;
  const la = Math.round(sr * lookaheadMs / 1000);
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let p = 0; for (const ch of channels) p = Math.max(p, Math.abs(ch[i]));
    need[i] = p > ceil ? ceil / p : 1;
  }
  // mínimo numa janela deslizante (lookahead) — deque monotônico
  const minAhead = new Float32Array(n), dq = [];
  for (let i = n - 1; i >= 0; i--) {
    while (dq.length && need[dq[dq.length - 1]] >= need[i]) dq.pop();
    dq.push(i);
    while (dq[0] > i + la) dq.shift();
    minAhead[i] = need[dq[0]];
  }
  const rel = 1 - Math.exp(-1 / (sr * releaseMs / 1000));
  const att = 1 - Math.exp(-1 / Math.max(1, la / 3));
  let g = 1;
  for (let i = 0; i < n; i++) {
    const tgt = minAhead[i];
    g = tgt < g ? g + att * (tgt - g) : g + rel * (tgt - g);
    const gg = Math.min(g, need[i]); // garante o teto
    for (const ch of channels) ch[i] *= gg;
  }
  return channels;
}

// Masteriza: leva ao loudness alvo e limita
export function master(channels, sr, { targetLufs = -14, ceilingDb = -1 } = {}) {
  const cur = measureLUFS(channels, sr);
  // o limitador derruba um pouco o volume: ajusta o ganho em algumas passadas
  const base = Math.min(24, targetLufs - cur);
  let gainDb = base, out = null, after = cur;
  for (let it = 0; it < 4; it++) {
    out = channels.map(ch => { const o = new Float32Array(ch.length), g = Math.pow(10, gainDb / 20); for (let i = 0; i < ch.length; i++) o[i] = ch[i] * g; return o; });
    limit(out, sr, { ceilingDb });
    after = measureLUFS(out, sr);
    if (Math.abs(after - targetLufs) < 0.3) break;
    gainDb = Math.min(base + 6, gainDb + (targetLufs - after)); // no máx. +6 dB de esmagamento
  }
  channels.forEach((ch, c) => ch.set(out[c]));
  return { before: cur, after };
}

// ---------- WAV ----------
export function encodeWav(channels, sr) {
  const n = channels[0].length, nc = channels.length, bytes = 44 + n * nc * 2;
  const buf = new ArrayBuffer(bytes), v = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, bytes - 8, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true);
  v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, n * nc * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const s = Math.max(-1, Math.min(1, channels[c][i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
  }
  return buf;
}
