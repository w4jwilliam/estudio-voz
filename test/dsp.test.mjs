import * as D from '../dsp.js';
const sr = 44100;
const vox = (fFn, secs) => { // voz sintética: harmônicos com envelope tipo formante
  const n = sr * secs, x = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) {
    const f = fFn(i / sr); ph += 2 * Math.PI * f / sr;
    let s = 0;
    for (let h = 1; h <= 20; h++) { const fh = f * h; if (fh > 8000) break; s += Math.sin(ph * h) / h * Math.exp(-((fh - 700) ** 2) / 2e5) + Math.sin(ph * h) / (h * 4); }
    x[i] = 0.3 * s;
  }
  return x;
};
const midiHz = m => 440 * 2 ** ((m - 69) / 12);
const median = a => { const b = [...a].filter(Boolean).sort((p, q) => p - q); return b[b.length >> 1]; };

// 1) Tom: progressão Am F C G (acordes com harmônicos) + baixo
function chords(prog, secs = 1.5) {
  const n = Math.floor(sr * secs), x = new Float32Array(n * prog.length * 2);
  let off = 0;
  for (let rep = 0; rep < 2; rep++) for (const ch of prog) {
    for (const m of ch) { const f = midiHz(m); for (let i = 0; i < n; i++) { let s = 0; for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * i / sr) / h; x[off + i] += 0.08 * s * Math.exp(-i / sr); } }
    off += n;
  }
  return x;
}
const tests = [
  ['Lá menor (Am F C G)', [[57, 45, 60, 64], [53, 41, 57, 60], [48, 55, 60, 64], [43, 55, 59, 62]], 9, 'minor'],
  ['Ré maior (D G A D)', [[50, 54, 57, 62], [43, 55, 59, 62], [45, 57, 61, 64], [50, 54, 57, 62]], 2, 'major'],
  ['Fá# menor (F#m D A E)', [[42, 54, 57, 61], [38, 54, 57, 62], [45, 57, 61, 64], [40, 56, 59, 64]], 6, 'minor'],
];
for (const [label, prog, t, m] of tests) {
  const k = D.detectKey([chords(prog)], sr);
  console.log(label, '→', k.name, k.tonic === t && k.mode === m ? 'OK' : 'ERRO', k.ranking.map(r => r.name + ' ' + r.score.toFixed(2)).join(' | '));
}

// 2) Pitch tracking
const steady = vox(() => 220, 1);
console.log('YIN 220Hz →', median(D.trackPitch(steady, sr).f0).toFixed(2));

// 3) Autotune: voz desafinada (Lá4 + 40 cents com vibrato lento) em Lá maior → deve ir p/ 440
const off = vox(t => 440 * 2 ** (0.4 / 12) * (1 + 0.004 * Math.sin(2 * Math.PI * 1.5 * t)), 2);
let t0 = performance.now();
const tuned = D.autotune(off, sr, { tonic: 9, mode: 'major', speed: 0 });
console.log('autotune 2s em', (performance.now() - t0).toFixed(0), 'ms');
console.log('antes', median(D.trackPitch(off, sr).f0).toFixed(1), 'depois', median(D.trackPitch(tuned, sr).f0).toFixed(1), '(alvo 440)');
// desvio em cents ao longo do tempo
const tr = D.trackPitch(tuned, sr).f0.filter(Boolean).map(f => 1200 * Math.log2(f / 440));
console.log('cents depois: máx |desvio| =', Math.max(...tr.slice(10, -10).map(Math.abs)).toFixed(1));
// nota fora da escala: Dó#5 (554) em Dó maior → deve ir para Ré (587) ou Dó (523)
const cs = vox(() => midiHz(73) * 2 ** (0.3 / 12), 1); // 30 cents acima de C#5 → mais perto de D5
console.log('C#+30c em Dó maior →', median(D.trackPitch(D.autotune(cs, sr, { tonic: 0, mode: 'major', speed: 0 }), sr).f0).toFixed(1), '(D5=587.3)');
// nível
const rms = a => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
console.log('RMS antes/depois', rms(off).toFixed(3), rms(tuned).toFixed(3));

// 4) performance: 3 minutos
const long = vox(t => 200 + 50 * Math.sin(t), 180);
t0 = performance.now(); D.autotune(long, sr, { tonic: 0, mode: 'minor', speed: 30 });
console.log('autotune 3min em', ((performance.now() - t0) / 1000).toFixed(1), 's');
t0 = performance.now(); D.detectKey([long], sr); console.log('tom 3min em', ((performance.now() - t0) / 1000).toFixed(1), 's');

// 5) master
const mix = [vox(() => 150, 10), vox(() => 150, 10)];
const res = D.master(mix, sr, { targetLufs: -10 });
let pk = 0; for (const ch of mix) for (const v of ch) pk = Math.max(pk, Math.abs(v));
console.log('master LUFS', res.before.toFixed(1), '→', res.after.toFixed(1), 'pico dB', (20 * Math.log10(pk)).toFixed(2));
