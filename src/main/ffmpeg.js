/* SlaxxCUT – FFmpeg helpers (main process). Done by IT-DUMMKOPFEN */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let FFMPEG = process.env.SLAXX_FFMPEG || null;
function ffmpegPath() {
  if (FFMPEG) return FFMPEG;
  try {
    let p = require('ffmpeg-static');
    if (p && p.includes('app.asar') && !p.includes('app.asar.unpacked')) p = p.replace('app.asar', 'app.asar.unpacked');
    if (p && fs.existsSync(p)) { FFMPEG = p; return p; }
  } catch (e) { /* ignore */ }
  FFMPEG = 'ffmpeg';
  return FFMPEG;
}

function run(args, opts = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath(), ['-nostdin'].concat(args), { windowsHide: true, cwd: opts.cwd || undefined, stdio: ['ignore', 'pipe', 'pipe'] });
    let timer = null;
    if (opts.timeout) timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (e) { /* */ } }, opts.timeout);
    const out = []; let err = '';
    proc.stdout.on('data', d => { if (opts.collect !== false) out.push(d); if (opts.onStdout) opts.onStdout(d); });
    proc.stderr.on('data', d => { err += d.toString(); if (err.length > 2e6) err = err.slice(-1e6); if (opts.onStderr) opts.onStderr(d.toString()); });
    proc.on('error', reject);
    proc.on('close', code => { if (timer) clearTimeout(timer); resolve({ code, stdout: Buffer.concat(out), stderr: err }); });
    if (opts.onSpawn) opts.onSpawn(proc);
  });
}

/* ---------------- probe ---------------- */
function parseTime(s) {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
}
async function probe(file) {
  const { stderr } = await run(['-hide_banner', '-i', file]);
  const info = { path: file, duration: 0, hasVideo: false, hasAudio: false, width: 0, height: 0, fps: 0, vcodec: '', acodec: '', rotation: 0, isImage: false };
  const dm = /Duration:\s*([\d:.]+)/.exec(stderr);
  if (dm) info.duration = parseTime(dm[1]);
  const lines = stderr.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const vm = /Stream #\d+:\d+.*?: Video: ([^\s,]+)(.*)/.exec(l);
    if (vm && !info.hasVideo) {
      if (/attached pic/.test(l)) continue; // cover art in mp3
      info.hasVideo = true; info.vcodec = vm[1];
      const sz = /, (\d{2,5})x(\d{2,5})/.exec(vm[2]);
      if (sz) { info.width = +sz[1]; info.height = +sz[2]; }
      const fr = /([\d.]+) fps/.exec(vm[2]) || /([\d.]+) tbr/.exec(vm[2]);
      if (fr) info.fps = parseFloat(fr[1]);
      for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
        const rm = /rotation of (-?[\d.]+) degrees/.exec(lines[j]) || /rotate\s*:\s*(-?\d+)/.exec(lines[j]);
        if (rm) { info.rotation = Math.round(parseFloat(rm[1])); break; }
        if (/Stream #/.test(lines[j])) break;
      }
    }
    const am = /Stream #\d+:\d+.*?: Audio: ([^\s,]+)/.exec(l);
    if (am && !info.hasAudio) { info.hasAudio = true; info.acodec = am[1]; }
  }
  if (Math.abs(info.rotation) % 180 === 90) { const w = info.width; info.width = info.height; info.height = w; }
  const imgCodecs = ['png', 'mjpeg', 'bmp', 'webp', 'tiff', 'gif', 'heic', 'hevc'];
  const ext = path.extname(file).slice(1).toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'heic', 'heif'].includes(ext) && imgCodecs.includes(info.vcodec)) {
    info.isImage = true; info.duration = 0; info.hasAudio = false;
  }
  if (!info.hasVideo && !info.hasAudio) throw new Error('Unsupported or unreadable file: ' + path.basename(file));
  return info;
}

/** which files the built-in Chromium player can play directly */
function needsProxy(info, ext, opts = {}) {
  if (info.isImage) return !['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'].includes(ext);
  if (info.hasVideo) {
    const okV = ['h264', 'vp8', 'vp9', 'av1'].includes(info.vcodec);
    const okC = ['mp4', 'm4v', 'mov', 'webm', 'mkv'].includes(ext);
    const okA = !info.hasAudio || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(info.acodec) || info.acodec.startsWith('pcm_');
    if (!okV || !okC || !okA) return true;
    if (opts.proxyLarge && Math.max(info.width, info.height) > 1920) return true;
    return false;
  }
  const okA = ['mp3', 'aac', 'flac', 'opus', 'vorbis'].includes(info.acodec) || info.acodec.startsWith('pcm_');
  const okC = ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac'].includes(ext);
  return !(okA && okC);
}

function cacheKey(file) {
  let st = { size: 0, mtimeMs: 0 };
  try { st = fs.statSync(file); } catch (e) { /* ignore */ }
  return crypto.createHash('sha1').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 16);
}

/* ---------------- proxy ---------------- */
async function makeProxy(file, info, cacheDir, onProgress, onSpawn) {
  const key = cacheKey(file);
  const isImg = info.isImage;
  const out = path.join(cacheDir, key + (isImg ? '_proxy.png' : info.hasVideo ? '_proxy.mp4' : '_proxy.m4a'));
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return out;
  const tmp = out + '.part' + path.extname(out);
  let args;
  if (isImg) args = ['-y', '-hide_banner', '-i', file, '-frames:v', '1', tmp];
  else if (info.hasVideo) {
    args = ['-y', '-hide_banner', '-i', file, '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale='min(1280,iw)':-2,format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15',
      '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmp];
  } else {
    args = ['-y', '-hide_banner', '-i', file, '-vn', '-c:a', 'aac', '-b:a', '192k', '-progress', 'pipe:1', '-nostats', tmp];
  }
  const res = await run(args, {
    collect: false, onSpawn,
    onStdout: (d) => {
      const m = /out_time_ms=(\d+)/.exec(d.toString());
      if (m && info.duration && onProgress) onProgress(Math.min(1, +m[1] / 1e6 / info.duration));
    }
  });
  if (res.code !== 0) { try { fs.unlinkSync(tmp); } catch (e) { /* */ } throw new Error('Proxy failed: ' + res.stderr.slice(-400)); }
  fs.renameSync(tmp, out);
  return out;
}

/* ---------------- thumbnails (filmstrip) ---------------- */
function stripCount(d) { return Math.min(200, Math.max(10, Math.ceil(d / 1.5))); }
async function filmstrip(file, info, cacheDir) {
  const key = cacheKey(file);
  // sprite of small pictures (10 per row) – the timeline shows them as real thumbnails, not stretched
  const out = path.join(cacheDir, key + '_strip2.jpg');
  if (fs.existsSync(out)) return out;
  const TW = 160, TH = 90;
  let args;
  if (info.isImage) {
    args = ['-y', '-hide_banner', '-i', file, '-vf', `scale=${TW}:${TH}:force_original_aspect_ratio=increase,crop=${TW}:${TH}`, '-frames:v', '1', '-q:v', '4', out];
  } else {
    const d = Math.max(0.1, info.duration);
    const n = stripCount(d), rows = Math.ceil(n / 10);
    args = ['-y', '-hide_banner', '-i', file, '-an', '-vf',
      `fps=${(n / d).toFixed(6)},scale=${TW}:${TH}:force_original_aspect_ratio=increase,crop=${TW}:${TH},tile=10x${rows}`,
      '-frames:v', '1', '-q:v', '5', out];
  }
  let res = await run(args);
  if (res.code !== 0 || !fs.existsSync(out)) {
    // fallback without keyframe skipping (short clips)
    args = args.filter(a => a !== '-skip_frame' && a !== 'nokey');
    res = await run(args);
  }
  return fs.existsSync(out) ? out : null;
}

async function poster(file, info, cacheDir) {
  const key = cacheKey(file);
  const out = path.join(cacheDir, key + '_poster.jpg');
  if (fs.existsSync(out)) return out;
  const at = info.isImage ? 0 : Math.min(1, info.duration / 3);
  const args = ['-y', '-hide_banner', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=320:180:force_original_aspect_ratio=decrease', '-q:v', '4', out];
  await run(args);
  return fs.existsSync(out) ? out : null;
}

/* ---------------- waveform peaks ---------------- */
async function waveform(file, cacheDir) {
  const key = cacheKey(file);
  const out = path.join(cacheDir, key + '_wave.json');
  if (fs.existsSync(out)) { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { /* regenerate */ } }
  const rate = 4000, per = 40; // 100 peaks per second
  const res = await run(['-hide_banner', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1']);
  const buf = res.stdout;
  const samples = Math.floor(buf.length / 2);
  const peaks = [];
  for (let i = 0; i < samples; i += per) {
    let m = 0;
    for (let j = i; j < Math.min(samples, i + per); j++) { const v = Math.abs(buf.readInt16LE(j * 2)); if (v > m) m = v; }
    peaks.push(Math.round(m / 327.67));
  }
  const data = { pps: rate / per, peaks };
  try { fs.writeFileSync(out, JSON.stringify(data)); } catch (e) { /* ignore */ }
  return data;
}

/* ---------------- loudness ---------------- */
async function measureLoudness(file, start, dur) {
  const args = ['-hide_banner', '-nostats'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', file);
  if (dur > 0) args.push('-t', String(dur));
  args.push('-vn', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-');
  const { stderr } = await run(args);
  const m = /Integrated loudness:\s*I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(stderr);
  if (!m || m[1] === '-inf') return null;
  return parseFloat(m[1]);
}

/* ---------------- encoders ---------------- */
const HW = ['h264', 'hevc', 'av1'].flatMap(c => ['videotoolbox', 'nvenc', 'qsv', 'amf'].map(h => c + '_' + h));
let encCache = null;
async function encoders() {
  if (encCache) return encCache;
  const { stdout } = await run(['-hide_banner', '-encoders']);
  const s = stdout.toString();
  const has = (n) => new RegExp('\\s' + n + '\\s').test(s);
  const list = { libx264: has('libx264'), libx265: has('libx265'), libsvtav1: has('libsvtav1'), 'libaom-av1': has('libaom-av1') };
  // verify hardware encoders actually work on this machine
  await Promise.all(HW.map(async (hw) => {
    list[hw] = false;
    if (!has(hw)) return;
    try {
      const r = await run(['-hide_banner', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=0.2', '-pix_fmt', 'yuv420p', '-c:v', hw, '-f', 'null', '-'], { timeout: 8000 });
      list[hw] = r.code === 0;
    } catch (e) { /* not usable */ }
  }));
  encCache = list;
  return list;
}


/* ---------------- derived media (reverse / stabilize / freeze) ---------------- */
function progressParser(total, onProgress) {
  return (d) => {
    const m = /out_time_ms=(\d+)/.exec(d.toString());
    if (m && total > 0 && onProgress) onProgress(Math.min(1, +m[1] / 1e6 / total));
  };
}
async function reverseMedia(info, start, end, outDir, onProgress, onSpawn) {
  const key = cacheKey(info.path) + '_' + Math.round(start * 1000) + '_' + Math.round(end * 1000);
  const hasV = info.hasVideo && !info.isImage;
  const out = path.join(outDir, path.basename(info.path).replace(/\.[^.]+$/, '') + '_rueckwaerts_' + key.slice(-6) + (hasV ? '.mp4' : '.wav'));
  if (fs.existsSync(out)) return out;
  const tmp = fs.mkdtempSync(path.join(outDir, '.rev-'));
  try {
    const seg = 5, total = end - start, parts = [];
    for (let i = 0, a = start; a < end - 0.01; i++, a += seg) {
      const len = Math.min(seg, end - a);
      const f = path.join(tmp, 'p' + String(i).padStart(4, '0') + (hasV ? '.mp4' : '.wav'));
      const args = ['-y', '-hide_banner', '-ss', String(a), '-t', String(len), '-i', info.path];
      if (hasV) args.push('-vf', 'reverse', '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-g', '12', '-pix_fmt', 'yuv420p');
      else args.push('-vn');
      if (info.hasAudio) args.push('-af', 'areverse', '-c:a', hasV ? 'aac' : 'pcm_s16le', '-ar', '48000', '-ac', '2');
      else args.push('-an');
      args.push(f);
      const r = await run(args, { onSpawn });
      if (r.code !== 0) throw new Error('reverse failed: ' + r.stderr.slice(-300));
      parts.push(f);
      if (onProgress) onProgress(Math.min(0.95, (a + len - start) / total));
    }
    parts.reverse();
    fs.writeFileSync(path.join(tmp, 'list.txt'), parts.map(f => "file '" + path.basename(f) + "'").join('\n'));
    const r = await run(['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', out], { cwd: tmp, onSpawn });
    if (r.code !== 0) throw new Error('concat failed: ' + r.stderr.slice(-300));
    return out;
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* */ } }
}
async function stabilizeMedia(info, start, end, outDir, onProgress, onSpawn) {
  const key = cacheKey(info.path) + '_' + Math.round(start * 1000) + '_' + Math.round(end * 1000);
  const out = path.join(outDir, path.basename(info.path).replace(/\.[^.]+$/, '') + '_stabil_' + key.slice(-6) + '.mp4');
  if (fs.existsSync(out)) return out;
  const args = ['-y', '-hide_banner', '-ss', String(start), '-t', String(end - start), '-i', info.path,
    '-vf', 'deshake=rx=48:ry=48:edge=mirror', '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'];
  if (info.hasAudio) args.push('-c:a', 'aac', '-b:a', '256k'); else args.push('-an');
  args.push('-progress', 'pipe:1', '-nostats', out + '.part.mp4');
  const r = await run(args, { collect: false, onSpawn, onStdout: progressParser(end - start, onProgress) });
  if (r.code !== 0) throw new Error('stabilize failed: ' + r.stderr.slice(-300));
  fs.renameSync(out + '.part.mp4', out);
  return out;
}
async function freezeFrame(file, t, outDir) {
  const out = path.join(outDir, path.basename(file).replace(/\.[^.]+$/, '') + '_standbild_' + Math.round(t * 1000) + '.png');
  if (fs.existsSync(out)) return out;
  const r = await run(['-y', '-hide_banner', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', out]);
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('freeze failed: ' + r.stderr.slice(-300));
  return out;
}

/* ---------------- audio pre-render (denoise, declick, de-esser, pitch) ---------------- */
async function renderAudio(job, outDir, onProgress, onSpawn) {
  const out = path.join(outDir, 'afx_' + job.key + '.wav');
  if (fs.existsSync(out) && fs.statSync(out).size > 44) return out;
  const chain = ['aresample=48000', 'aformat=channel_layouts=stereo'].concat(job.chain).concat(['aresample=48000']);
  const r = await run(['-y', '-hide_banner', '-ss', String(job.start), '-t', String(job.end - job.start), '-i', job.path, '-vn',
    '-af', chain.join(','), '-c:a', 'pcm_s16le', '-progress', 'pipe:1', '-nostats', out + '.part.wav'],
  { collect: false, onSpawn, onStdout: progressParser(job.end - job.start, onProgress) });
  if (r.code !== 0) throw new Error('audio render failed: ' + r.stderr.slice(-300));
  fs.renameSync(out + '.part.wav', out);
  return out;
}

/* ---------------- audio analysis ---------------- */
async function audioLevels(file, start, dur) {
  const args = ['-hide_banner', '-nostats'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', file);
  if (dur > 0) args.push('-t', String(dur));
  args.push('-vn', '-af', 'volumedetect', '-f', 'null', '-');
  const { stderr } = await run(args);
  const mean = /mean_volume:\s*(-?[\d.]+|-inf)/.exec(stderr), max = /max_volume:\s*(-?[\d.]+|-inf)/.exec(stderr);
  return { mean: mean && mean[1] !== '-inf' ? parseFloat(mean[1]) : null, max: max && max[1] !== '-inf' ? parseFloat(max[1]) : null };
}
async function detectSilence(file, start, dur, thresholdDb, minDur) {
  const args = ['-hide_banner', '-nostats', '-ss', String(Math.max(0, start)), '-i', file, '-t', String(dur), '-vn',
    '-af', `silencedetect=noise=${thresholdDb}dB:d=${minDur}`, '-f', 'null', '-'];
  const { stderr } = await run(args);
  const res = []; let cur = null;
  for (const l of stderr.split(/\r?\n/)) {
    const a = /silence_start:\s*(-?[\d.]+)/.exec(l), b = /silence_end:\s*(-?[\d.]+)/.exec(l);
    if (a) cur = Math.max(0, parseFloat(a[1]));
    if (b && cur != null) { res.push([cur, parseFloat(b[1])]); cur = null; }
  }
  if (cur != null) res.push([cur, dur]);
  return res; // relative to start
}

/* ---------------- scene changes ---------------- */
/** every picture that differs clearly from the one before: [{ t (relative to start), s (0…1) }] – the threshold is chosen later */
async function detectScenes(file, start, dur, onProgress, onSpawn) {
  const res = []; let buf = '', t = null, killed = false;
  const r = await run(['-hide_banner', '-nostats', '-ss', String(Math.max(0, start)), '-t', String(dur), '-i', file, '-an', '-sn',
    '-vf', "scale=320:-2:flags=fast_bilinear,select='gte(scene,0.08)',metadata=print", '-progress', 'pipe:1', '-f', 'null', '-'], {
    collect: false,
    onSpawn: (p) => { p.on('exit', (c, sig) => { killed = !!sig; }); if (onSpawn) onSpawn(p); },
    onStdout: progressParser(dur, onProgress),
    onStderr: (s) => {
      buf += s; const lines = buf.split(/\r?\n/); buf = lines.pop();
      for (const l of lines) {
        const a = /pts_time:\s*(-?[\d.]+)/.exec(l), b = /lavfi\.scene_score=([\d.]+)/.exec(l);
        if (a) t = parseFloat(a[1]);
        if (b && t != null) { res.push({ t, s: parseFloat(b[1]) }); t = null; }
      }
    }
  });
  if (killed) throw new Error('CANCELLED');
  if (r.code !== 0) throw new Error('scene detection failed: ' + r.stderr.slice(-300));
  return res.filter(x => x.t > 0.02 && x.t < dur - 0.02);
}

/* ---------------- recording conversion ---------------- */
async function toWav(src, out) {
  const r = await run(['-y', '-hide_banner', '-i', src, '-vn', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out]);
  if (r.code !== 0) throw new Error('convert failed: ' + r.stderr.slice(-300));
  return out;
}

module.exports = {
  reverseMedia, stabilizeMedia, freezeFrame, renderAudio, audioLevels, detectSilence, detectScenes, toWav, ffmpegPath, run, probe, needsProxy, makeProxy, filmstrip, poster, waveform, measureLoudness, encoders, cacheKey };
