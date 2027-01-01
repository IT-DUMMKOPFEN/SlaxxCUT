/* SlaxxCUT – beat detection (main process): onset strength → tempo → beat tracking. Done by IT-DUMMKOPFEN */
'use strict';
const ff = require('./ffmpeg');

const RATE = 11025, N = 512, HOP = 110; // ≈ 100 steps per second
const FPS = RATE / HOP;

/** in-place radix-2 FFT */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; const c = im[i]; im[i] = im[j]; im[j] = c; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, half = len >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(ang * k), s = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
        re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
      }
    }
  }
}

/** how much louder each frequency gets from one step to the next (all / only bass) */
function onsets(x) {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1), bins = N / 2;
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const all = new Float64Array(frames), bass = new Float64Array(frames);
  let prev = new Float64Array(bins), cur = new Float64Array(bins);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let s = 0, b = 0;
    for (let k = 1; k < bins; k++) {
      cur[k] = Math.log1p(100 * Math.hypot(re[k], im[k]) / N);
      const d = cur[k] - prev[k];
      if (f && d > 0) { s += d; if (k <= 8) b += d; } // k ≤ 8: below ≈ 170 Hz (kick drum)
    }
    all[f] = s; bass[f] = b;
    const t = prev; prev = cur; cur = t;
  }
  return { all, bass };
}

/** removes the slow background level and scales to unit variance */
function normalize(o) {
  const n = o.length, W = Math.round(FPS * 0.4), out = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < Math.min(n, W); i++) sum += o[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - W), b = Math.min(n, i + W);
    out[i] = Math.max(0, o[i] - sum / Math.max(1, b - a));
    if (i + W < n) sum += o[i + W];
    if (i - W >= 0) sum -= o[i - W];
  }
  let v = 0; for (const q of out) v += q * q;
  const sd = Math.sqrt(v / Math.max(1, n));
  if (sd > 0) for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

function tempo(o) {
  const lo = Math.round(FPS * 60 / 200), hi = Math.round(FPS * 60 / 55);
  const max = hi * 2 + 2, ac = new Float64Array(max + 1);
  for (let l = lo; l <= max; l++) { let s = 0; for (let i = l; i < o.length; i++) s += o[i] * o[i - l]; ac[l] = s / Math.max(1, o.length - l); }
  let best = 0, bl = 0;
  for (let l = lo; l <= hi; l++) {
    const pref = Math.exp(-0.5 * Math.pow(Math.log2((60 * FPS / l) / 120) / 0.9, 2)); // people tap around 120 BPM
    const s = (ac[l] + 0.5 * Math.max(ac[2 * l], ac[2 * l - 1], ac[2 * l + 1])) * pref;
    if (s > best) { best = s; bl = l; }
  }
  if (!bl) return 0;
  // fraction of a step from the neighbours (parabola)
  const a = ac[bl - 1] || 0, b = ac[bl], c = ac[bl + 1] || 0, den = a - 2 * b + c;
  return bl + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0);
}

/** dynamic programming (Ellis 2007): strong onsets in an even distance */
function track(o, period) {
  const n = o.length, score = new Float64Array(n), from = new Int32Array(n).fill(-1);
  const sm = new Float64Array(n);
  for (let i = 0; i < n; i++) sm[i] = 0.5 * o[i] + 0.25 * ((o[i - 1] || 0) + (o[i + 1] || 0));
  const A = Math.round(period * 0.5), B = Math.round(period * 2), TIGHT = 100;
  const pen = new Float64Array(B + 1);
  for (let d = A; d <= B; d++) pen[d] = -TIGHT * Math.pow(Math.log(d / period), 2);
  for (let i = 0; i < n; i++) {
    let best = 0, bj = -1;
    for (let d = A; d <= B && i - d >= 0; d++) { const s = score[i - d] + pen[d]; if (s > best) { best = s; bj = i - d; } }
    score[i] = sm[i] + best; from[i] = bj;
  }
  let e = n - 1;
  for (let i = Math.max(0, n - Math.round(period * 1.2)); i < n; i++) if (score[i] > score[e]) e = i;
  const beats = [];
  for (let i = e; i >= 0; i = from[i]) beats.push(i);
  beats.reverse();
  // drop "beats" in silence at the start and end
  const mean = beats.reduce((s, i) => s + sm[i], 0) / Math.max(1, beats.length);
  const loud = (i) => { let m = 0; for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++) m = Math.max(m, sm[k]); return m > mean * 0.25; };
  while (beats.length && !loud(beats[0])) beats.shift();
  while (beats.length && !loud(beats[beats.length - 1])) beats.pop();
  return beats;
}

/** samples (mono, RATE) → { bpm, beats: [seconds], bar: index (0…3) of the strongest beat of four } */
function analyze(x) {
  const { all, bass } = onsets(x);
  if (all.length < FPS * 2) return { bpm: 0, beats: [], bar: 0 };
  const o = normalize(all), bs = normalize(bass);
  const p = tempo(o);
  if (!p) return { bpm: 0, beats: [], bar: 0 };
  const idx = track(o, p);
  if (idx.length < 4) return { bpm: 0, beats: [], bar: 0 };
  const w = [0, 0, 0, 0], c = [0, 0, 0, 0];
  idx.forEach((i, k) => { let m = 0; for (let q = Math.max(0, i - 3); q <= Math.min(o.length - 1, i + 3); q++) m = Math.max(m, bs[q]); w[k % 4] += m; c[k % 4]++; });
  let bar = 0; for (let k = 1; k < 4; k++) if (w[k] / c[k] > w[bar] / c[bar] * 1.05) bar = k;
  const gaps = idx.slice(1).map((v, k) => v - idx[k]).sort((a, b) => a - b), mid = gaps.slice(Math.floor(gaps.length * 0.25), Math.ceil(gaps.length * 0.75));
  const per = mid.reduce((s, v) => s + v, 0) / mid.length;
  // the energy rises when the hit enters the window: measured ≈ 0.6 of the window after its start
  return { bpm: Math.round(600 * FPS / per) / 10, beats: idx.map(i => +((i * HOP + N * 0.6) / RATE).toFixed(4)), bar };
}

/** beats of a piece of a file, times relative to `start` */
async function detectBeats(file, start, dur, onSpawn) {
  let killed = false;
  const r = await ff.run(['-hide_banner', '-nostats', '-ss', String(Math.max(0, start)), '-t', String(dur), '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
    { onSpawn: (p) => { p.on('exit', (c, sig) => { killed = !!sig; }); if (onSpawn) onSpawn(p); } });
  if (killed) throw new Error('CANCELLED');
  if (r.code !== 0) throw new Error('beat detection failed: ' + r.stderr.slice(-300));
  const b = r.stdout, n = Math.floor(b.length / 4), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readFloatLE(i * 4);
  return analyze(x);
}

module.exports = { detectBeats, analyze, RATE };
