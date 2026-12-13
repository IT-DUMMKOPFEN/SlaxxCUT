/* SlaxxCUT – Anonymize: find number plates (German / European) and faces with small AI models
   (ONNX Runtime, everything runs locally) and pixelate or blur them.
   Pass 1 analyses a small copy of the frames, links the detections over time (tracking, gap filling,
   smoothing). Pass 2 decodes the full frames, covers the tracked areas and encodes a new file.
   Done by IT-DUMMKOPFEN */
'use strict';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const ff = require('./ffmpeg');

let ort = null;
function ortLib() {
  if (!ort) ort = require('onnxruntime-node');
  return ort;
}

const MODELS = {
  plate384: { file: 'plates-yolov9-t-384.onnx', size: 384 },
  plate640: { file: 'plates-yolov9-t-640.onnx', size: 640 },
  face: { file: 'faces-yunet-2023mar.onnx', size: 640 }
};
const sessions = new Map();
async function session(modelsDir, key) {
  const k = modelsDir + '|' + key;
  if (!sessions.has(k)) {
    const o = ortLib();
    const threads = Math.max(1, Math.min(8, require('os').cpus().length - 1));
    sessions.set(k, o.InferenceSession.create(path.join(modelsDir, MODELS[key].file), { intraOpNumThreads: threads, graphOptimizationLevel: 'all' }));
  }
  return sessions.get(k);
}

/* ---------------- detection ---------------- */

/** letterboxed RGB frame (S×S, rgb24) → CHW float tensor; bgr for YuNet (raw 0…255), rgb/255 for YOLO */
function toTensor(buf, S, mode) {
  const n = S * S, data = new Float32Array(3 * n);
  if (mode === 'bgr') for (let i = 0; i < n; i++) { data[i] = buf[i * 3 + 2]; data[n + i] = buf[i * 3 + 1]; data[2 * n + i] = buf[i * 3]; }
  else for (let i = 0; i < n; i++) { data[i] = buf[i * 3] / 255; data[n + i] = buf[i * 3 + 1] / 255; data[2 * n + i] = buf[i * 3 + 2] / 255; }
  return new (ortLib().Tensor)('float32', data, [1, 3, S, S]);
}
/** simple area downscale of a square rgb24 buffer */
function downscale(buf, S, T) {
  if (S === T) return buf;
  const out = Buffer.alloc(T * T * 3), k = S / T;
  for (let y = 0; y < T; y++) {
    const y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.floor((y + 1) * k));
    for (let x = 0; x < T; x++) {
      const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.floor((x + 1) * k));
      let r = 0, g = 0, b = 0, c = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * S + xx) * 3; r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; c++; }
      const o = (y * T + x) * 3; out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c;
    }
  }
  return out;
}
function iou(a, b) {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
  const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}
function nms(boxes, thr) {
  boxes.sort((a, b) => b[4] - a[4]);
  const keep = [];
  for (const b of boxes) if (!keep.some(k => iou(k, b) > thr)) keep.push(b);
  return keep;
}

async function detectPlates(sess, buf640, S, conf) {
  const img = downscale(buf640, 640, S);
  const out = await sess.run({ [sess.inputNames[0]]: toTensor(img, S, 'rgb') });
  const t = out[sess.outputNames[0]], o = t.data, n = t.dims[0];
  const res = [];
  const k = 640 / S;
  for (let i = 0; i < n; i++) {
    const s = o[i * 7 + 6];
    if (s < conf) continue;
    res.push([o[i * 7 + 1] * k, o[i * 7 + 2] * k, o[i * 7 + 3] * k, o[i * 7 + 4] * k, s]);
  }
  return res; // in 640-letterbox pixels
}

async function detectFaces(sess, buf640, conf) {
  const S = 640;
  const out = await sess.run({ [sess.inputNames[0]]: toTensor(buf640, S, 'bgr') });
  const res = [];
  for (const st of [8, 16, 32]) {
    const cols = S / st;
    const cls = out['cls_' + st].data, obj = out['obj_' + st].data, bb = out['bbox_' + st].data;
    const N = cls.length;
    for (let i = 0; i < N; i++) {
      const c = Math.min(1, Math.max(0, cls[i])), ob = Math.min(1, Math.max(0, obj[i]));
      const s = Math.sqrt(c * ob);
      if (s < conf) continue;
      const r = Math.floor(i / cols), cc = i % cols;
      const cx = (cc + bb[i * 4]) * st, cy = (r + bb[i * 4 + 1]) * st;
      const w = Math.exp(bb[i * 4 + 2]) * st, h = Math.exp(bb[i * 4 + 3]) * st;
      res.push([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, s]);
    }
  }
  return nms(res, 0.3);
}

/* ---------------- tracking ---------------- */

/**
 * Links detections over time. samples: [{t, boxes:[[x1,y1,x2,y2,score] normalised]}].
 * Returns tracks [{type, keys:[{t,b:[x1,y1,x2,y2]}]}] – smoothed, gaps bridged, with a short hold before/after.
 */
function track(samples, type, opt) {
  const gapMax = opt.gap || 0.7, minHits = opt.minHits || 2;
  const open = [], done = [];
  for (const s of samples) {
    const used = new Set();
    // match best IoU (or centre distance for small fast boxes)
    const pairs = [];
    open.forEach((tr, ti) => {
      const last = tr.keys[tr.keys.length - 1].b;
      s.boxes.forEach((b, bi) => {
        let sc = iou(last, b);
        if (sc < 0.05) {
          const cx = (last[0] + last[2]) / 2 - (b[0] + b[2]) / 2, cy = (last[1] + last[3]) / 2 - (b[1] + b[3]) / 2;
          const sz = Math.max(last[2] - last[0], last[3] - last[1], b[2] - b[0], b[3] - b[1]);
          const d = Math.hypot(cx, cy) / Math.max(1e-4, sz);
          if (d < 1.5) sc = 0.05 * (1.5 - d);
        }
        if (sc > 0) pairs.push([sc, ti, bi]);
      });
    });
    pairs.sort((a, b) => b[0] - a[0]);
    const tUsed = new Set();
    for (const [, ti, bi] of pairs) {
      if (tUsed.has(ti) || used.has(bi)) continue;
      tUsed.add(ti); used.add(bi);
      const b = s.boxes[bi];
      open[ti].keys.push({ t: s.t, b: b.slice(0, 4) });
      open[ti].hits++; open[ti].best = Math.max(open[ti].best, b[4]);
    }
    s.boxes.forEach((b, bi) => { if (!used.has(bi)) open.push({ type, keys: [{ t: s.t, b: b.slice(0, 4) }], hits: 1, best: b[4] }); });
    for (let i = open.length - 1; i >= 0; i--) if (s.t - open[i].keys[open[i].keys.length - 1].t > gapMax) done.push(open.splice(i, 1)[0]);
  }
  done.push(...open);
  const hold = opt.hold || 0.25;
  return done.filter(tr => tr.hits >= minHits || tr.best >= (opt.strong || 0.75)).map(tr => {
    // smoothing (moving average over 3 keys) to calm the cover
    const k = tr.keys;
    const sm = k.map((key, i) => {
      const a = k[Math.max(0, i - 1)], c = k[Math.min(k.length - 1, i + 1)];
      return { t: key.t, b: key.b.map((v, j) => (a.b[j] + 2 * v + c.b[j]) / 4) };
    });
    // hold the first/last position a moment longer (the AI often finds a plate a few frames late)
    sm.unshift({ t: sm[0].t - hold, b: sm[0].b.slice() });
    sm.push({ t: sm[sm.length - 1].t + hold, b: sm[sm.length - 1].b.slice() });
    return { type: tr.type, keys: sm.map(q => ({ t: +q.t.toFixed(3), b: q.b.map(v => +v.toFixed(4)) })) };
  });
}

/** box of a track at time t (linear between keys), or null */
function boxAt(tr, t) {
  const k = tr.keys;
  if (t < k[0].t || t > k[k.length - 1].t) return null;
  let i = 1;
  while (i < k.length && k[i].t < t) i++;
  if (i >= k.length) return k[k.length - 1].b;
  const a = k[i - 1], b = k[i], u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  return a.b.map((v, j) => v + (b.b[j] - v) * u);
}

/* ---------------- frame I/O ---------------- */

/** reads fixed-size frames from a stream and calls onFrame(buf) (awaited, so the decoder is paused meanwhile) */
function frameReader(stream, size, onFrame) {
  return new Promise((resolve, reject) => {
    let parts = [], have = 0, busy = Promise.resolve(), failed = null;
    stream.on('data', (d) => {
      parts.push(d); have += d.length;
      while (have >= size) {
        const all = Buffer.concat(parts);
        const frame = Buffer.from(all.subarray(0, size));
        parts = [all.subarray(size)]; have = parts[0].length;
        stream.pause();
        busy = busy.then(() => failed ? null : onFrame(frame)).catch(e => { failed = e; }).then(() => stream.resume());
      }
    });
    stream.on('end', () => busy.then(() => failed ? reject(failed) : resolve()));
    stream.on('error', reject);
  });
}

/* ---------------- covering ---------------- */

function pixelate(buf, W, H, x1, y1, x2, y2, block) {
  for (let by = y1; by < y2; by += block) {
    for (let bx = x1; bx < x2; bx += block) {
      const ex = Math.min(x2, bx + block), ey = Math.min(y2, by + block);
      let r = 0, g = 0, b = 0, c = 0;
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * W + x) * 3; r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; c++; }
      r /= c; g /= c; b /= c;
      for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * W + x) * 3; buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; }
    }
  }
}
/** 3× box blur (≈ gaussian) inside the rectangle; samples outside are clamped to the rectangle */
function blur(buf, W, H, x1, y1, x2, y2, rad) {
  const w = x2 - x1, h = y2 - y1;
  if (w < 2 || h < 2 || rad < 1) return;
  let src = new Float32Array(w * h * 3), tmp = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y1) * W + x + x1) * 3, o = (y * w + x) * 3; src[o] = buf[i]; src[o + 1] = buf[i + 1]; src[o + 2] = buf[i + 2]; }
  const r = Math.max(1, Math.round(rad));
  const pass = (a, b, horiz) => {
    const L = horiz ? w : h, M = horiz ? h : w;
    for (let m = 0; m < M; m++) {
      let sr = 0, sg = 0, sb = 0;
      const idx = (p) => { p = p < 0 ? 0 : p >= L ? L - 1 : p; return (horiz ? (m * w + p) : (p * w + m)) * 3; };
      for (let p = -r; p <= r; p++) { const i = idx(p); sr += a[i]; sg += a[i + 1]; sb += a[i + 2]; }
      for (let p = 0; p < L; p++) {
        const o = idx(p), n = 2 * r + 1;
        b[o] = sr / n; b[o + 1] = sg / n; b[o + 2] = sb / n;
        const ia = idx(p - r), ib = idx(p + r + 1);
        sr += a[ib] - a[ia]; sg += a[ib + 1] - a[ia + 1]; sb += a[ib + 2] - a[ia + 2];
      }
    }
  };
  for (let k = 0; k < 3; k++) { pass(src, tmp, true); pass(tmp, src, false); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y1) * W + x + x1) * 3, o = (y * w + x) * 3; buf[i] = src[o]; buf[i + 1] = src[o + 1]; buf[i + 2] = src[o + 2]; }
}
/** cover one area; faces get an oval with a soft edge, plates a rectangle */
function cover(buf, W, H, b, opt, oval) {
  const m = opt.margin;
  const bw = (b[2] - b[0]) * W, bh = (b[3] - b[1]) * H;
  let x1 = Math.floor(b[0] * W - bw * m), y1 = Math.floor(b[1] * H - bh * m), x2 = Math.ceil(b[2] * W + bw * m), y2 = Math.ceil(b[3] * H + bh * m);
  x1 = Math.max(0, x1); y1 = Math.max(0, y1); x2 = Math.min(W, x2); y2 = Math.min(H, y2);
  if (x2 - x1 < 2 || y2 - y1 < 2) return;
  const short = Math.min(x2 - x1, y2 - y1);
  const orig = oval ? Buffer.from(buf) : null;
  if (opt.style === 'blur') blur(buf, W, H, x1, y1, x2, y2, Math.max(2, short * (0.12 + 0.35 * opt.strength)));
  else pixelate(buf, W, H, x1, y1, x2, y2, Math.max(3, Math.round(short * (0.15 + 0.45 * opt.strength))));
  if (oval) { // restore the corners outside the oval (soft edge)
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = (x2 - x1) / 2, ry = (y2 - y1) / 2;
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) {
      const d = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry);
      if (d < 0.9) continue;
      const a = d >= 1 ? 0 : (1 - d) / 0.1, i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) buf[i + c] = orig[i + c] + (buf[i + c] - orig[i + c]) * a;
    }
  }
}

/* ---------------- job ---------------- */

/**
 * Anonymize the piece [a, b] (seconds) of a video.
 * opt: { plates, faces, style: 'pixel'|'blur', strength 0…1, margin, accuracy: 'fast'|'exact', sensitivity 0…1 }
 * Returns { path, tracks, duration }.
 */
async function anonymize(info, a, b, opt, dir, modelsDir, onProgress, onSpawn) {
  fs.mkdirSync(dir, { recursive: true });
  const dur = Math.max(0.1, b - a);
  const W = info.width, H = info.height;
  if (!W || !H) throw new Error('No picture in this file');
  const fps = Math.min(60, info.fps || 30);
  const exact = opt.accuracy === 'exact';
  const afps = exact ? Math.min(fps, 30) : Math.min(fps, 15);
  const sens = Math.max(0, Math.min(1, opt.sensitivity == null ? 0.5 : +opt.sensitivity));
  const plateConf = 0.55 - 0.35 * sens, faceConf = 0.75 - 0.35 * sens;
  const pSess = opt.plates ? await session(modelsDir, exact ? 'plate640' : 'plate384') : null;
  const fSess = opt.faces ? await session(modelsDir, 'face') : null;
  const PS = exact ? 640 : 384;

  // --- pass 1: analysis on 640×640 letterboxed frames
  const S = 640, r = Math.min(S / W, S / H), nw = Math.round(W * r), nh = Math.round(H * r);
  const dw = Math.floor((S - nw) / 2), dh = Math.floor((S - nh) / 2);
  const toNorm = (q) => [(q[0] - dw) / r / W, (q[1] - dh) / r / H, (q[2] - dw) / r / W, (q[3] - dh) / r / H, q[4]];
  const plateS = [], faceS = [];
  const dec1 = spawn(ff.ffmpegPath(), ['-nostdin', '-v', 'error', '-ss', String(a), '-t', String(dur), '-i', info.path, '-an',
    '-vf', `fps=${afps},scale=${nw}:${nh}:flags=area,pad=${S}:${S}:${dw}:${dh}:color=0x727272`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (onSpawn) onSpawn(dec1);
  const total1 = Math.max(1, Math.round(dur * afps));
  let n1 = 0;
  await frameReader(dec1.stdout, S * S * 3, async (buf) => {
    const t = n1 / afps; n1++;
    if (pSess) plateS.push({ t, boxes: (await detectPlates(pSess, buf, PS, plateConf)).map(toNorm) });
    if (fSess) faceS.push({ t, boxes: (await detectFaces(fSess, buf, faceConf)).map(toNorm) });
    if (onProgress) onProgress(Math.min(0.5, 0.5 * n1 / total1));
  });
  if (dec1.killed) throw new Error('CANCELLED');
  const tracks = [];
  if (pSess) tracks.push(...track(plateS, 'plate', { gap: 0.8, minHits: exact ? 2 : 1, hold: 0.3 }));
  if (fSess) tracks.push(...track(faceS, 'face', { gap: 0.8, minHits: 2, hold: 0.3 }));

  // --- pass 2: cover and encode
  const out = path.join(dir, `${path.parse(info.path).name}_anonym_${Math.round(a * 1000)}_${Math.round(b * 1000)}_${Date.now().toString(36)}.mp4`);
  const dec2 = spawn(ff.ffmpegPath(), ['-nostdin', '-v', 'error', '-ss', String(a), '-t', String(dur), '-i', info.path, '-an',
    '-vf', `fps=${fps},scale=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const encArgs = ['-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-'];
  if (info.hasAudio) encArgs.push('-ss', String(a), '-t', String(dur), '-i', info.path, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '256k');
  encArgs.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-shortest', out);
  const enc = spawn(ff.ffmpegPath(), encArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let encErr = ''; enc.stderr.on('data', d => { encErr += d; if (encErr.length > 1e5) encErr = encErr.slice(-5e4); });
  if (onSpawn) { onSpawn(dec2); onSpawn(enc); }
  const encDone = new Promise((res) => enc.on('close', res));
  const total2 = Math.max(1, Math.round(dur * fps));
  let n2 = 0;
  const copt = { style: opt.style === 'blur' ? 'blur' : 'pixel', strength: Math.max(0, Math.min(1, opt.strength == null ? 0.5 : +opt.strength)), margin: Math.max(0, Math.min(1, opt.margin == null ? 0.15 : +opt.margin)) };
  await frameReader(dec2.stdout, W * H * 3, async (buf) => {
    const t = n2 / fps; n2++;
    for (const tr of tracks) {
      const bx = boxAt(tr, t);
      if (bx) cover(buf, W, H, bx, Object.assign({}, copt, tr.type === 'face' ? { margin: copt.margin + 0.1 } : {}), tr.type === 'face');
    }
    if (!enc.stdin.write(buf)) await new Promise(res => enc.stdin.once('drain', res));
    if (onProgress) onProgress(0.5 + 0.5 * Math.min(1, n2 / total2));
  });
  enc.stdin.end();
  const code = await encDone;
  if (dec2.killed || enc.killed) throw new Error('CANCELLED');
  if (code !== 0 || !fs.existsSync(out)) throw new Error('Encoding failed: ' + encErr.slice(-400));
  return { path: out, tracks, counts: { plates: tracks.filter(x => x.type === 'plate').length, faces: tracks.filter(x => x.type === 'face').length } };
}

/** quick self-test for the CI smoke test: both models load and run */
async function selfTest(modelsDir) {
  const res = {};
  for (const k of Object.keys(MODELS)) {
    const s = await session(modelsDir, k);
    const S = MODELS[k].size;
    const o = await s.run({ [s.inputNames[0]]: new (ortLib().Tensor)('float32', new Float32Array(3 * S * S), [1, 3, S, S]) });
    res[k] = Object.keys(o).length;
  }
  return res;
}

module.exports = { anonymize, selfTest, track, boxAt, MODELS };
