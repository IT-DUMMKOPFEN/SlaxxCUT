/* SlaxxCUT – editing operations on the project model. Done by IT-DUMMKOPFEN */
(function () {
  const SC = window.SC = window.SC || {};
  const core = SC.core, store = SC.store, S = store.S;
  const t = (k) => SC.t(k);
  const EPS = 1e-4;

  function P() { return S.project; }
  function track(id) { return P().tracks.find(x => x.id === id); }
  function clipsOn(trackId, exclude) { return P().clips.filter(c => c.trackId === trackId && !(exclude && exclude.has(c.id))); }
  function overlaps(trackId, a, b, exclude) {
    return clipsOn(trackId, exclude).some(c => c.start < b - EPS && core.clipEnd(c) > a + EPS);
  }
  function isFree(trackId, a, b, exclude) { return !overlaps(trackId, a, b, exclude); }

  function kindFor(m) { return m.isImage ? 'image' : m.hasVideo ? 'video' : 'audio'; }

  function makeClip(m, o) {
    const kind = kindFor(m);
    const isImg = kind === 'image';
    const dur = isImg ? (S.settings.imageDuration || 5) : m.duration;
    return Object.assign({
      id: core.uid('clip'), trackId: null, kind, mediaId: m.id,
      start: 0, in: 0, out: dur, speed: 1, volume: 0, fadeIn: 0, fadeOut: 0, opacity: 1,
      fit: 'contain', transform: { scale: 1, x: 0, y: 0 }, effects: [], transIn: null, transOut: null,
      audioDetached: false, muted: false
    }, o || {});
  }
  function makeText(o, template, props) {
    const text = props ? JSON.parse(JSON.stringify(props)) : SC.text.defaults(template || 'free');
    if (props && template) text.template = template;
    const isScroll = text.template === 'ticker' || text.template === 'credits';
    return Object.assign({
      id: core.uid('clip'), trackId: null, kind: 'text', mediaId: null,
      start: 0, in: 0, out: isScroll ? 12 : 5, speed: 1, volume: 0, fadeIn: 0, fadeOut: 0, opacity: 1,
      fit: 'stretch', transform: { scale: 1, x: 0, y: 0 }, effects: [], transIn: null, transOut: null,
      text
    }, o || {});
  }

  function makeOverlay(o, type) {
    return Object.assign({
      id: core.uid('clip'), trackId: null, kind: 'overlay', mediaId: null,
      start: 0, in: 0, out: 10, speed: 1, volume: 0, fadeIn: 0, fadeOut: 0, opacity: 1,
      fit: 'stretch', transform: { scale: 1, x: 0, y: 0 }, effects: [], transIn: null, transOut: null,
      overlay: { type: type || 'rain', params: {} }
    }, o || {});
  }

  /** removes everything on a track inside [a,b) (overwrite edit) */
  function clearRange(trackId, a, b, exclude) {
    const p = P();
    for (const c of clipsOn(trackId, exclude).slice()) {
      const s = c.start, e = core.clipEnd(c), sp = c.speed || 1;
      if (e <= a + EPS || s >= b - EPS) continue;
      if (s >= a - EPS && e <= b + EPS) { p.clips.splice(p.clips.indexOf(c), 1); continue; }
      if (s < a && e > b) { // split around
        const right = JSON.parse(JSON.stringify(c));
        right.id = core.uid('clip');
        right.in = c.in + (b - s) * sp; right.start = b; right.transIn = null; right.fadeIn = 0;
        c.out = c.in + (a - s) * sp; c.transOut = null; c.fadeOut = 0;
        p.clips.push(right);
        continue;
      }
      if (s < a) { c.out = c.in + (a - s) * sp; c.transOut = null; c.fadeOut = Math.min(c.fadeOut, core.clipDuration(c)); }
      else { const cut = (b - s) * sp; c.in += cut; c.start = b; c.transIn = null; c.fadeIn = Math.min(c.fadeIn, core.clipDuration(c)); }
    }
  }

  /** first track (preferring `pref`, then below, then above) that is free in [a,b) */
  function findFreeTrack(pref, a, b, exclude) {
    const tr = P().tracks;
    const i0 = Math.max(0, tr.findIndex(x => x.id === pref));
    const order = [];
    for (let i = i0; i < tr.length; i++) order.push(i);
    for (let i = i0 - 1; i >= 0; i--) order.push(i);
    for (const i of order) if (!tr[i].locked && isFree(tr[i].id, a, b, exclude)) return tr[i].id;
    return null;
  }

  function addTrack() {
    if (P().tracks.length >= core.MAX_TRACKS) { SC.ui.toast(t('toast.maxTracks')); return null; }
    const tr = core.newTrack(P().tracks.length);
    tr.name = t('track') + ' ' + (P().tracks.length + 1);
    P().tracks.push(tr);
    return tr;
  }

  /** place a media clip; avoids overwriting by using a free track when possible */
  function placeMedia(m, trackId, start, inP, outP, opts) {
    if (!m || m.status === 'error') return null;
    const c = makeClip(m);
    if (inP != null) c.in = inP;
    if (outP != null) c.out = outP;
    if (c.out - c.in < 0.05) { c.in = 0; c.out = c.kind === 'image' ? (S.settings.imageDuration || 5) : m.duration; }
    c.start = Math.max(0, start);
    const d = core.clipDuration(c);
    let tid = trackId;
    const tr = track(tid);
    if (!tr || tr.locked || !isFree(tid, c.start, c.start + d)) {
      tid = (opts && opts.overwrite) ? tid : findFreeTrack(trackId, c.start, c.start + d);
      if (!tid) {
        const nt = addTrack();
        tid = nt ? nt.id : trackId;
        if (!nt) clearRange(tid, c.start, c.start + d);
      }
    }
    if (opts && opts.overwrite) clearRange(tid, c.start, c.start + d);
    c.trackId = tid;
    P().clips.push(c);
    return c;
  }

  function appendMedia(m, inP, outP) {
    const end = core.projectDuration(P());
    let trackId = S.selectedTrack || P().tracks[0].id;
    if (m && !m.hasVideo && !m.isImage) {
      // audio → prefer a track that already holds audio, else the last track
      const at = P().clips.find(c => c.kind === 'audio');
      trackId = at ? at.trackId : P().tracks[P().tracks.length - 1].id;
      const trEnd = Math.max(0, ...clipsOn(trackId).map(core.clipEnd));
      return placeMedia(m, trackId, trEnd, inP, outP);
    }
    const trEnd = Math.max(0, ...clipsOn(trackId).map(core.clipEnd));
    return placeMedia(m, trackId, trEnd || (P().clips.length ? end : 0), inP, outP);
  }

  function split(c, at) {
    const s = c.start, e = core.clipEnd(c);
    if (at <= s + 0.02 || at >= e - 0.02) return null;
    if (track(c.trackId).locked) return null;
    const sp = c.speed || 1;
    const right = JSON.parse(JSON.stringify(c));
    right.id = core.uid('clip');
    right.in = c.in + (at - s) * sp; right.start = at;
    right.transIn = null; right.fadeIn = 0;
    if (c.keys) { // keyframe times are clip-relative: cut the curves at the split point
      const d = at - s, lk = {}, rk = {};
      for (const prop of Object.keys(c.keys)) {
        const l = c.keys[prop] || []; if (!l.length) continue;
        const v = core.keyValueAt(c, prop, d);
        const L = l.filter(k => k.t < d - 0.02), R = l.filter(k => k.t > d + 0.02).map(k => ({ t: +(k.t - d).toFixed(3), v: k.v }));
        lk[prop] = L.concat([{ t: +d.toFixed(3), v }]); rk[prop] = [{ t: 0, v }].concat(R);
      }
      c.keys = lk; right.keys = rk;
    }
    c.out = c.in + (at - s) * sp; c.transOut = null; c.fadeOut = 0;
    if (right.kind === 'text' || right.kind === 'image' || right.kind === 'overlay') { right.out = right.out - right.in; right.in = 0; }
    P().clips.push(right);
    return right;
  }

  function remove(ids) {
    const p = P();
    p.clips = p.clips.filter(c => !ids.has(c.id) || track(c.trackId).locked);
  }
  function rippleDelete(ids) {
    const p = P();
    const del = p.clips.filter(c => ids.has(c.id) && !track(c.trackId).locked);
    // process per track from right to left
    const byTrack = {};
    for (const c of del) (byTrack[c.trackId] = byTrack[c.trackId] || []).push(c);
    for (const [tid, list] of Object.entries(byTrack)) {
      list.sort((a, b) => b.start - a.start);
      for (const c of list) {
        const d = core.clipDuration(c), s = c.start;
        p.clips.splice(p.clips.indexOf(c), 1);
        for (const o of p.clips) if (o.trackId === tid && o.start >= s - EPS) o.start = Math.max(0, o.start - d);
      }
    }
  }

  function maxOut(c) {
    const m = c.mediaId ? core.mediaById(P(), c.mediaId) : null;
    if (!m || m.isImage || c.kind === 'text' || c.kind === 'image' || c.kind === 'overlay') return Infinity;
    return m.duration;
  }

  /**
   * speed change keeps exactly the same piece of the film (in…out) – the clip gets longer or shorter
   * and the following clips on the same track move along (ripple), so nothing of a cut part is lost
   */
  function setSpeed(c, sp) {
    const oldEnd = core.clipEnd(c), oldSp = c.speed || 1;
    c.speed = sp;
    // keyframes stay on the same moment of the film
    if (c.keys) for (const prop of Object.keys(c.keys)) for (const k of (c.keys[prop] || [])) k.t = +(k.t * oldSp / sp).toFixed(3);
    const delta = core.clipEnd(c) - oldEnd;
    if (Math.abs(delta) > EPS) {
      for (const o of clipsOn(c.trackId, new Set([c.id]))) if (o.start >= oldEnd - EPS) o.start = Math.max(0, o.start + delta);
    }
  }

  function detachAudio(c) {
    const m = c.mediaId ? core.mediaById(P(), c.mediaId) : null;
    if (!m || !m.hasAudio || c.kind !== 'video') { SC.ui.toast(t('toast.noAudio')); return null; }
    if (c.audioDetached) return null;
    const a = c.start, b = core.clipEnd(c);
    const tr = P().tracks;
    const ti = tr.findIndex(x => x.id === c.trackId);
    let tid = null;
    for (let i = ti + 1; i < tr.length && !tid; i++) if (!tr[i].locked && isFree(tr[i].id, a, b)) tid = tr[i].id;
    for (let i = ti - 1; i >= 0 && !tid; i--) if (!tr[i].locked && isFree(tr[i].id, a, b)) tid = tr[i].id;
    if (!tid) { const nt = addTrack(); if (!nt) { SC.ui.toast(t('toast.noFreeTrack'), 'error'); return null; } tid = nt.id; }
    const ac = makeClip(m, {
      kind: 'audio', trackId: tid, start: c.start, in: c.in, out: c.out, speed: c.speed, volume: c.volume,
      fadeIn: c.fadeIn, fadeOut: c.fadeOut, effects: (c.effects || []).filter(e => e.type === 'dynnorm'),
      transIn: c.transIn ? Object.assign({}, c.transIn) : null, transOut: c.transOut ? Object.assign({}, c.transOut) : null
    });
    c.audioDetached = true;
    P().clips.push(ac);
    return ac;
  }

  function hasVisual(c) { return c.kind === 'video' || c.kind === 'image' || c.kind === 'text' || c.kind === 'overlay'; }
  function hasAudioClip(c) { return core.clipHasAudio(P(), c) || c.kind === 'audio'; }

  /** apply an effect from the effects panel to a clip. Returns a toast key or null */
  function applyEffect(c, type) {
    const def = core.EFFECTS[type];
    if (!def) return null;
    if (track(c.trackId).locked) return 'toast.locked';
    switch (type) {
      case 'slowmo': setSpeed(c, 0.5); return 'toast.speedSet';
      case 'timelapse': setSpeed(c, 4); return 'toast.speedSet';
      case 'detach': return detachAudio(c) ? 'toast.detached' : null;
      case 'louder': if (!hasAudioClip(c)) return 'toast.noAudio'; c.volume = Math.min(24, (+c.volume || 0) + 3); return null;
      case 'quieter': if (!hasAudioClip(c)) return 'toast.noAudio'; c.volume = Math.max(-60, (+c.volume || 0) - 3); return null;
      case 'text': return null;
      case 'reverse': case 'freeze': case 'stabilize': case 'normalize': case 'silence': case 'match': return null; // async → SC.edit.runAction
    }
    if ((def.cat === 'color' || def.cat === 'motion') && !hasVisual(c)) return 'toast.onlyVisual';
    if (type === 'dynnorm' && !hasAudioClip(c)) return 'toast.noAudio';
    c.effects = c.effects || [];
    // motion effects of the same type replace each other
    const existing = c.effects.find(e => e.type === type);
    if (existing) return null;
    if (def.cat === 'image' && type === 'rotate' && c.kind === 'text') return 'toast.onlyVisual';
    c.effects.push({ id: core.uid('fx'), type, params: core.defaultParams(type), enabled: true });
    return 'toast.fxAdded';
  }

  /** transition at a clip edge; if there's an adjacent clip, both sides are set (paired) */
  function applyTransition(c, edge, type, dur, dir) {
    const d = dur || S.settings.transitionDuration || 1;
    const def = core.TRANSITIONS[type] || {};
    const dd = dir || (def.dirs ? def.dirs[0] : undefined);
    const nb = core.neighbors(P(), c);
    if (edge === 'in') {
      c.transIn = { type, d, dir: dd };
      if (nb.prev) nb.prev.transOut = { type, d, dir: dd };
    } else {
      c.transOut = { type, d, dir: dd };
      if (nb.next) nb.next.transIn = { type, d, dir: dd };
    }
  }
  /**
   * Auto transition: on every track with pictures, close the gaps and let neighbouring clips overlap by
   * `dur` seconds (A loses dur/2 at the end, B dur/2 at the start – that material becomes the overlap),
   * everything behind moves to the left, and a transition is set at every cut.
   * Pure audio tracks (music) are not touched. opt: { dur, type | 'random', fadeEnds }
   */
  function autoTransition(opt) {
    const D = Math.max(0.5, Math.min(2, +opt.dur || 1)), half = D / 2;
    const types = Object.keys(core.TRANSITIONS);
    const pick = () => {
      const type = opt.type === 'random' ? types[Math.floor(Math.random() * types.length)] : (core.TRANSITIONS[opt.type] ? opt.type : 'crossfade');
      const dirs = core.TRANSITIONS[type].dirs;
      return { type, dir: dirs ? (opt.type === 'random' ? dirs[Math.floor(Math.random() * dirs.length)] : dirs[0]) : undefined };
    };
    let cuts = 0, skipped = 0;
    for (const tr of P().tracks) {
      if (tr.locked) continue;
      const list = P().clips.filter(c => c.trackId === tr.id).sort((a, b) => a.start - b.start);
      if (!list.some(c => c.kind !== 'audio')) continue; // music / sound-only track stays as it is
      for (const c of list) { c.transIn = null; c.transOut = null; }
      let pos = list[0].start;
      for (let i = 0; i < list.length; i++) {
        const B = list[i];
        if (i > 0) {
          const A = list[i - 1];
          if (core.clipDuration(A) >= D * 1.5 && core.clipDuration(B) >= D * 1.5) {
            A.out -= half * (A.speed || 1);
            B.in += half * (B.speed || 1);
            if (B.keys) for (const prop of Object.keys(B.keys)) {
              B.keys[prop] = (B.keys[prop] || []).map(k => ({ t: +(k.t - half).toFixed(3), v: k.v })).filter(k => k.t >= -0.001).map(k => ({ t: Math.max(0, k.t), v: k.v }));
            }
            pos = core.clipEnd(A);
            const p = pick();
            A.transOut = { type: p.type, d: D, dir: p.dir };
            B.transIn = { type: p.type, d: D, dir: p.dir };
            cuts++;
          } else skipped++;
        }
        B.start = Math.max(0, pos);
        pos = core.clipEnd(B);
      }
      if (opt.fadeEnds) {
        const first = list[0], last = list[list.length - 1];
        if (!first.transIn) first.transIn = { type: 'fade', d: D };
        if (!last.transOut) last.transOut = { type: 'fade', d: D };
      }
    }
    return { cuts, skipped };
  }
  function removeTransition(c, edge) {
    const nb = core.neighbors(P(), c);
    if (edge === 'in') { c.transIn = null; if (nb.prev && nb.prev.transOut) nb.prev.transOut = null; }
    else { c.transOut = null; if (nb.next && nb.next.transIn) nb.next.transIn = null; }
  }

  async function matchLoudness(clips) {
    const list = clips.filter(c => hasAudioClip(c) && c.mediaId);
    if (!list.length) { SC.ui.toast(t('toast.noAudio')); return; }
    SC.ui.toast(t('toast.measuring'));
    const target = -16;
    const res = [];
    for (const c of list) {
      const m = core.mediaById(P(), c.mediaId);
      const L = await window.api.loudness(m.path, c.in, c.out - c.in);
      if (L != null && isFinite(L)) res.push([c.id, Math.max(-20, Math.min(20, target - L))]);
    }
    store.change('match', () => {
      for (const [id, g] of res) { const c = store.clipById(id); if (c) c.volume = Math.round(g * 10) / 10; }
    });
    SC.ui.toast(t('toast.matched'), 'ok');
  }

  function duplicate(ids) {
    const out = [];
    for (const c of P().clips.filter(x => ids.has(x.id))) {
      const n = JSON.parse(JSON.stringify(c));
      n.id = core.uid('clip');
      const d = core.clipDuration(c);
      n.start = core.clipEnd(c);
      n.transIn = null; n.transOut = null;
      if (!isFree(n.trackId, n.start, n.start + d)) {
        const tid = findFreeTrack(n.trackId, n.start, n.start + d);
        if (tid) n.trackId = tid; else clearRange(n.trackId, n.start, n.start + d);
      }
      P().clips.push(n); out.push(n.id);
    }
    return out;
  }
  function copy(ids) {
    const list = P().clips.filter(c => ids.has(c.id));
    if (!list.length) return;
    const t0 = Math.min(...list.map(c => c.start));
    S.clipboard = list.map(c => Object.assign(JSON.parse(JSON.stringify(c)), { _rel: c.start - t0 }));
  }
  function paste(at) {
    if (!S.clipboard) return [];
    const out = [];
    for (const src of S.clipboard) {
      const n = JSON.parse(JSON.stringify(src));
      n.id = core.uid('clip'); n.start = at + (src._rel || 0); delete n._rel;
      if (!P().tracks.find(x => x.id === n.trackId)) n.trackId = S.selectedTrack || P().tracks[0].id;
      const d = core.clipDuration(n);
      if (!isFree(n.trackId, n.start, n.start + d)) {
        const tid = findFreeTrack(n.trackId, n.start, n.start + d);
        if (tid) n.trackId = tid; else clearRange(n.trackId, n.start, n.start + d);
      }
      if (n.mediaId && !core.mediaById(P(), n.mediaId)) continue;
      P().clips.push(n); out.push(n.id);
    }
    return out;
  }


  /* ---------------- async actions (render jobs / analysis) ---------------- */
  const t2 = (k) => SC.t(k);
  function busy(label, onCancel) {
    const back = SC.ui.el('div', { class: 'busy-overlay' });
    const box = SC.ui.el('div', { class: 'busy-box' });
    const txt = SC.ui.el('div', { text: label });
    const bar = SC.ui.el('div', { class: 'progress' }, [SC.ui.el('div')]);
    box.append(SC.ui.el('div', { class: 'spinner' }), txt, bar);
    if (onCancel) {
      const cb = SC.ui.el('button', { class: 'btn', type: 'button', text: t2('dlg.cancel') });
      cb.addEventListener('click', () => { cb.disabled = true; onCancel(); });
      box.append(cb);
    }
    back.append(box); document.body.append(back);
    return { set(k) { bar.firstChild.style.width = Math.round(k * 100) + '%'; }, close() { back.remove(); } };
  }
  async function addDerivedMedia(file, base) {
    const list = await SC.media.importFiles([file]);
    const m = list[0];
    if (m && base) m.name = SC.ui.basename(file);
    return m;
  }
  /** replace clip source by a derived media file (reverse/stabilize) */
  async function deriveClip(c, kind) {
    const m = core.mediaById(P(), c.mediaId);
    if (!m || m.isImage || c.kind === 'text') { SC.ui.toast(t2('toast.onlyMovie')); return; }
    const jobId = core.uid('job');
    const b = busy(t2(kind === 'reverse' ? 'busy.reverse' : 'busy.stabilize'));
    const off = window.api.onJobProgress((id, k) => { if (id === jobId) b.set(k); });
    try {
      const info = { path: m.path, hasVideo: m.hasVideo && !m.isImage, hasAudio: m.hasAudio, isImage: false, duration: m.duration };
      const fn = kind === 'reverse' ? window.api.reverseMedia : window.api.stabilizeMedia;
      const file = await fn(jobId, info, c.in, c.out);
      const nm = await addDerivedMedia(file, true);
      if (!nm) return;
      store.change(kind, () => {
        const cc = store.clipById(c.id);
        if (!cc) return;
        cc.mediaId = nm.id; cc.in = 0; cc.out = nm.duration || (c.out - c.in);
        if (cc.keys) delete cc.keys;
      });
      SC.ui.toast(t2(kind === 'reverse' ? 'toast.reversed' : 'toast.stabilized'), 'ok');
    } catch (e) { SC.ui.toast(String(e.message || e), 'error'); } finally { off(); b.close(); }
  }
  /** freeze frame: split at playhead and insert a still image (ripple on this track) */
  async function freezeFrame(c, at, dur) {
    const m = core.mediaById(P(), c.mediaId);
    if (!m || c.kind !== 'video') { SC.ui.toast(t2('toast.onlyMovie')); return; }
    if (at <= c.start || at >= core.clipEnd(c)) at = c.start + core.clipDuration(c) / 2;
    const file = await window.api.freezeFrame(m.path, core.sourceTime(c, at));
    const im = await addDerivedMedia(file);
    if (!im) return;
    const d = dur || 3;
    store.change('freeze', () => {
      const cc = store.clipById(c.id);
      const right = split(cc, at);
      for (const o of P().clips) if (o.trackId === cc.trackId && o.start >= at - EPS && o !== cc) o.start += d;
      const still = makeClip(im, { trackId: cc.trackId, start: at, in: 0, out: d, fit: cc.fit, transform: Object.assign({}, cc.transform), effects: (cc.effects || []).filter(e => core.isColorEffect(e.type) || core.isGeoEffect(e.type)) });
      P().clips.push(still);
      void right;
    });
    SC.ui.toast(t2('toast.frozen'), 'ok');
  }
  /** normalise peaks to -1 dBFS */
  async function normalizePeak(clips) {
    const list = clips.filter(c => hasAudioClip(c) && c.mediaId);
    if (!list.length) { SC.ui.toast(t2('toast.noAudio')); return; }
    const res = [];
    for (const c of list) {
      const m = core.mediaById(P(), c.mediaId);
      const L = await window.api.audioLevels(m.path, c.in, c.out - c.in);
      if (L && L.max != null) res.push([c.id, Math.max(-20, Math.min(30, -1 - L.max))]);
    }
    store.change('normalize', () => { for (const [id, g] of res) { const c = store.clipById(id); if (c) c.volume = Math.round(g * 10) / 10; } });
    SC.ui.toast(t2('toast.normalized'), 'ok');
  }
  /** remove silent parts from a clip (splits + ripple) */
  async function removeSilence(c, thresholdDb, minDur) {
    const m = core.mediaById(P(), c.mediaId);
    if (!m || !hasAudioClip(c)) { SC.ui.toast(t2('toast.noAudio')); return; }
    const sp = c.speed || 1;
    // the clip's own gain shifts what counts as "silent" in the source file
    const th = (thresholdDb == null ? -40 : thresholdDb) - (+c.volume || 0);
    const sil = await window.api.detectSilence(m.path, c.in, c.out - c.in, Math.max(-90, Math.min(-5, th)), minDur || 0.6);
    const len = (c.out - c.in) / sp, s0 = c.start;
    if (!sil.length) { SC.ui.toast(t2('toast.noSilence')); return; }
    store.change('silence', () => {
      // work from the end so earlier positions stay valid
      const pieces = sil.map(([a, b]) => [c.start + a / sp, c.start + b / sp]).sort((x, y) => y[0] - x[0]);
      for (const [a0, b0] of pieces) {
        // keep a little breathing room, except at the clip's own start/end
        const a = a0 <= s0 + 0.02 ? a0 : a0 + 0.08, b = b0 >= s0 + len - 0.02 ? b0 : b0 - 0.08;
        if (b - a < 0.1) continue;
        const cur = P().clips.find(o => o.trackId === c.trackId && o.start <= a + EPS && core.clipEnd(o) >= b - EPS && (o.mediaId === c.mediaId));
        if (!cur) continue;
        const mid = split(cur, a) || cur;
        const tail = split(mid, b);
        const ids = new Set([mid.id]);
        rippleDelete(ids);
        void tail;
      }
    });
    SC.ui.toast(t2('toast.silenceRemoved'), 'ok');
  }
  async function runAction(type, clips) {
    const c = clips[0];
    switch (type) {
      case 'reverse': if (c) await deriveClip(c, 'reverse'); break;
      case 'stabilize': if (c) await deriveClip(c, 'stabilize'); break;
      case 'freeze': if (c) await freezeFrame(c, S.playhead); break;
      case 'normalize': await normalizePeak(clips.length ? clips : P().clips); break;
      case 'match': await matchLoudness(clips.length ? clips : P().clips); break;
      case 'silence': if (c) await removeSilence(c); break;
      case 'anonymize': for (const x of clips.filter(x => x.kind === 'video')) await anonymizeClip(x); break;
    }
  }

  /* ---------------- anonymize (AI: number plates + faces) ---------------- */
  const anonHash = (p) => JSON.stringify([p.plates, p.faces, p.style, p.strength, p.margin, p.accuracy, p.sensitivity]);
  /**
   * Runs the detection on the ORIGINAL film piece of the clip and swaps in the covered file.
   * The original stays known in fx.src, so settings can be changed and recalculated, and removing
   * the effect brings the original back (also for single pieces of a cut clip).
   */
  async function anonymizeClip(c0) {
    let c = store.clipById(c0.id) || c0;
    if (c.kind !== 'video') { SC.ui.toast(t2('toast.onlyMovie')); return; }
    let fx = (c.effects || []).find(e => e.type === 'anonymize');
    if (!fx) {
      store.change('anon-add', () => { const cc = store.clipById(c.id); cc.effects = (cc.effects || []).concat([{ type: 'anonymize', params: core.defaultParams('anonymize') }]); });
      c = store.clipById(c.id); fx = c.effects.find(e => e.type === 'anonymize');
    }
    const p = Object.assign(core.defaultParams('anonymize'), fx.params || {});
    if (!p.plates && !p.faces) { SC.ui.toast(t2('anon.nothing')); return; }
    const srcMediaId = fx.src ? fx.src.mediaId : c.mediaId;
    const base = fx.src ? fx.src.in : 0;
    const oin = base + c.in, oout = base + c.out;
    const m = core.mediaById(P(), srcMediaId);
    if (!m || m.isImage) { SC.ui.toast(t2('toast.onlyMovie')); return; }
    const jobId = core.uid('job');
    const b = busy(t2('busy.anonymize'), () => window.api.cancelJob(jobId));
    const off = window.api.onJobProgress((id, k) => { if (id === jobId) b.set(k); });
    try {
      const info = { path: m.path, width: m.width, height: m.height, fps: m.fps, hasVideo: true, hasAudio: m.hasAudio, isImage: false, duration: m.duration };
      const res = await window.api.anonymizeMedia(jobId, info, oin, oout, p);
      const nm = await addDerivedMedia(res.path, true);
      if (!nm) return;
      store.change('anonymize', () => {
        const cc = store.clipById(c.id);
        if (!cc) return;
        const f = (cc.effects || []).find(e => e.type === 'anonymize');
        cc.mediaId = nm.id; cc.in = 0; cc.out = nm.duration || (oout - oin);
        if (f) { f.src = { mediaId: srcMediaId, in: oin, out: oout }; f.result = { plates: res.counts.plates, faces: res.counts.faces, hash: anonHash(p) }; }
      });
      SC.ui.toast(t2('anon.done').replace('{p}', res.counts.plates).replace('{f}', res.counts.faces), 'ok');
      if (SC.inspector && SC.inspector.render) SC.inspector.render();
    } catch (e) {
      if (String(e.message || e).indexOf('CANCELLED') < 0) SC.ui.toast(t2('anon.failed') + ' ' + String(e.message || e), 'error');
    } finally { off(); b.close(); }
  }
  /** effect removed: back to the original film piece */
  function restoreAnonymized(c, fx) {
    if (!fx || !fx.src) return;
    c.mediaId = fx.src.mediaId; c.in = fx.src.in + c.in; c.out = fx.src.in + c.out;
  }

  /* ---------------- keyframes ---------------- */
  function keyAt(c, prop, tLocal) {
    const l = c.keys && c.keys[prop];
    return l ? l.find(k => Math.abs(k.t - tLocal) < 0.02) : null;
  }
  function setKey(c, prop, tLocal, v) {
    c.keys = Object.assign({}, c.keys || {});
    const l = (c.keys[prop] || []).slice();
    const ex = l.find(k => Math.abs(k.t - tLocal) < 0.02);
    if (ex) ex.v = v; else l.push({ t: Math.max(0, +tLocal.toFixed(3)), v });
    l.sort((a, b) => a.t - b.t);
    c.keys[prop] = l;
  }
  function removeKey(c, prop, tLocal) {
    if (!c.keys || !c.keys[prop]) return;
    c.keys = Object.assign({}, c.keys, { [prop]: c.keys[prop].filter(k => Math.abs(k.t - tLocal) >= 0.02) });
    if (!c.keys[prop].length) delete c.keys[prop];
  }
  function clearKeys(c, prop) { if (c.keys) { c.keys = Object.assign({}, c.keys); delete c.keys[prop]; } }

  /* ---------------- markers ---------------- */
  const MARKER_COLORS = ['#ffb547', '#3ad29f', '#ff5d6c', '#7fc4ff', '#c38cff'];
  function addMarker(t) {
    P().markers = P().markers || [];
    if (P().markers.some(m => Math.abs(m.t - t) < 0.05)) return null;
    const m = { id: core.uid('mk'), t, label: '', color: MARKER_COLORS[P().markers.length % MARKER_COLORS.length] };
    P().markers.push(m);
    P().markers.sort((a, b) => a.t - b.t);
    return m;
  }

  /* ---------------- audio selection editing (clip-range based, non-destructive) ---------------- */
  /** isolates [a,b] of clip c into its own piece and returns it */
  function isolate(c, a, b) {
    let mid = c;
    if (a > c.start + 0.02) mid = split(c, a) || c;
    if (b < core.clipEnd(mid) - 0.02) split(mid, b);
    return mid;
  }

  SC.edit = {
    runAction, deriveClip, freezeFrame, normalizePeak, removeSilence, keyAt, setKey, removeKey, clearKeys, addMarker, isolate, MARKER_COLORS,
    anonymizeClip, restoreAnonymized, anonHash,
    autoTransition,
    makeClip, makeText, makeOverlay, clearRange, findFreeTrack, isFree, overlaps, addTrack, placeMedia, appendMedia, split, remove, rippleDelete,
    maxOut, setSpeed, detachAudio, applyEffect, applyTransition, removeTransition, matchLoudness, duplicate, copy, paste, clipsOn, hasVisual, hasAudioClip
  };
})();
