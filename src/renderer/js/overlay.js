/* SlaxxCUT – animated overlays (rain, snow, old film, film strip).
   Each overlay consists of a few periodic picture tiles; core.overlayParts() moves them with expressions,
   so the edit preview and the FFmpeg export show exactly the same pictures. Done by IT-DUMMKOPFEN */
(function () {
  const SC = window.SC = window.SC || {};

  /** seeded random numbers – the same overlay always looks the same */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hexRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
    const n = m ? parseInt(m[1], 16) : 0xffffff;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgba = (h, a) => { const c = hexRgb(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };

  /** draw fn(ctx, x, y) at every periodic copy so the tile wraps seamlessly (period = W × H) */
  function wrapDraw(ctx, W, H, nx, ny, x, y, fn) {
    for (let i = -1; i <= nx; i++) for (let j = -1; j <= ny; j++) fn(ctx, x + i * W, y + j * H);
  }

  function renderPart(cv, c, W, H, part) {
    const def = SC.core.overlayParts(c).find(q => q.part === part);
    const nat = def ? def.native : { w: 1, h: 1 };
    const cw = Math.max(2, Math.round(nat.w * W)), ch = Math.max(2, Math.round(nat.h * H));
    if (cv.width !== cw) cv.width = cw;
    if (cv.height !== ch) cv.height = ch;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    const p = SC.core.overlayParams(c);
    const type = (c.overlay || {}).type;
    const k = H / 1080; // sizes are designed for 1080p
    const seedBase = (type || '').length * 977 + part.length * 131;
    const R = rng(seedBase + 12345);
    if (type === 'rain') {
      if (part === 'dark') { ctx.fillStyle = `rgba(10,16,28,${+p.darken})`; ctx.fillRect(0, 0, cw, ch); return cv; }
      const near = part === 'near';
      const n = Math.round((near ? 220 : 520) * +p.density * (W * H) / (1920 * 1080));
      const ang = (+p.angle) * Math.PI / 180;
      const len = (near ? 70 : 38) * +p.length * k;
      const dx = Math.sin(ang) * len, dy = Math.cos(ang) * len;
      ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const x = R() * W, y = R() * H, a = (+p.opacity) * (near ? 0.55 + 0.45 * R() : 0.25 + 0.3 * R());
        const lw = Math.max(1, (near ? 3 : 1.7) * k * (0.7 + 0.6 * R()));
        wrapDraw(ctx, W, H, nat.w, nat.h, x, y, (g, X, Y) => {
          if (X + dx < -len || X - len > cw || Y + dy < -len || Y - len > ch) return;
          const gr = g.createLinearGradient(X, Y, X + dx, Y + dy);
          gr.addColorStop(0, rgba(p.color, 0)); gr.addColorStop(1, rgba(p.color, a));
          g.strokeStyle = gr; g.lineWidth = lw;
          g.beginPath(); g.moveTo(X, Y); g.lineTo(X + dx, Y + dy); g.stroke();
        });
      }
      return cv;
    }
    if (type === 'snow') {
      const f = { far: [420, 1.6, 0.55], mid: [190, 3.2, 0.8], near: [70, 6, 1] }[part] || [100, 3, 1];
      const n = Math.round(f[0] * +p.density * (W * H) / (1920 * 1080));
      for (let i = 0; i < n; i++) {
        const x = R() * W, y = R() * H;
        const r = Math.max(0.8, f[1] * +p.size * k * (0.6 + 0.8 * R()));
        const a = (+p.opacity) * f[2] * (0.6 + 0.4 * R());
        wrapDraw(ctx, W, H, nat.w, nat.h, x, y, (g, X, Y) => {
          if (X < -r || X > cw + r || Y < -r || Y > ch + r) return;
          const gr = g.createRadialGradient(X, Y, 0, X, Y, r);
          gr.addColorStop(0, rgba(p.color, a)); gr.addColorStop(0.55, rgba(p.color, a * 0.75)); gr.addColorStop(1, rgba(p.color, 0));
          g.fillStyle = gr; g.beginPath(); g.arc(X, Y, r, 0, Math.PI * 2); g.fill();
        });
      }
      return cv;
    }
    if (type === 'oldfilm') {
      if (part === 'base') {
        if (+p.tint > 0.01) { ctx.fillStyle = rgba(p.tintColor, 0.42 * +p.tint); ctx.fillRect(0, 0, cw, ch); }
        if (+p.vignette > 0.01) {
          const gr = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.25, cw / 2, ch / 2, Math.hypot(cw, ch) / 2);
          gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, `rgba(0,0,0,${0.25 * +p.vignette})`); gr.addColorStop(1, `rgba(0,0,0,${0.9 * +p.vignette})`);
          ctx.fillStyle = gr; ctx.fillRect(0, 0, cw, ch);
        }
        return cv;
      }
      if (part === 'flicker') {
        // 4 brightness steps side by side; the layer jumps between them every frame
        const lv = [0, 0.35, 0.7, 1];
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i % 2 === 0 && i > 0 ? `rgba(255,248,230,${0.06 * lv[i] * +p.flicker})` : `rgba(0,0,0,${0.32 * lv[i] * +p.flicker})`;
          ctx.fillRect(Math.round(i * W), 0, Math.round(W) + 1, ch);
        }
        return cv;
      }
      if (part === 'dust') {
        const n = Math.round(60 * +p.dust);
        for (let i = 0; i < n; i++) {
          const x = R() * W, y = R() * H, dark = R() < 0.8;
          const col = dark ? `rgba(15,10,5,${0.45 + 0.5 * R()})` : `rgba(255,252,240,${0.4 + 0.4 * R()})`;
          const hair = R() < 0.12;
          const sz = (hair ? 14 + 30 * R() : 1 + 4 * R()) * k;
          const rot = R() * Math.PI * 2, bend = (R() - 0.5) * 1.6;
          wrapDraw(ctx, W, H, nat.w, nat.h, x, y, (g, X, Y) => {
            if (X < -60 * k || X > cw + 60 * k || Y < -60 * k || Y > ch + 60 * k) return;
            g.fillStyle = col; g.strokeStyle = col;
            if (hair) {
              g.lineWidth = Math.max(1, 1.4 * k);
              g.beginPath(); g.moveTo(X, Y);
              g.quadraticCurveTo(X + Math.cos(rot + bend) * sz, Y + Math.sin(rot + bend) * sz, X + Math.cos(rot) * sz * 1.6, Y + Math.sin(rot) * sz * 1.6);
              g.stroke();
            } else { g.beginPath(); g.ellipse(X, Y, sz, sz * (0.5 + 0.5 * R()), rot, 0, Math.PI * 2); g.fill(); }
          });
        }
        return cv;
      }
      if (part === 'scratch') {
        const n = Math.max(1, Math.round(5 * +p.scratches));
        for (let i = 0; i < n; i++) {
          const x = R() * W, light = R() < 0.35, a = 0.25 + 0.45 * R();
          const lw = Math.max(1, (0.8 + 1.8 * R()) * k);
          const wob = (R() - 0.5) * 12 * k, y0 = R() < 0.3 ? R() * ch * 0.6 : 0, y1 = y0 + ch * (0.4 + 0.6 * R());
          for (const X of [x, x + W]) {
            ctx.strokeStyle = light ? `rgba(255,250,235,${a})` : `rgba(20,14,8,${a})`;
            ctx.lineWidth = lw;
            ctx.beginPath(); ctx.moveTo(X, y0);
            ctx.bezierCurveTo(X + wob, y0 + (y1 - y0) / 3, X - wob, y0 + 2 * (y1 - y0) / 3, X + wob * 0.3, y1);
            ctx.stroke();
          }
        }
        return cv;
      }
      return cv;
    }
    if (type === 'filmstrip') {
      const bw = Math.max(4, +p.width * W);
      const n = Math.max(2, Math.round(+p.perfs));
      const pitch = H / n;
      const hw = bw * 0.46, hh = Math.min(pitch * 0.62, hw * 0.75), rr = Math.min(hw, hh) * 0.22;
      const sides = p.sides === 'left' ? [0] : p.sides === 'right' ? [1] : [0, 1];
      for (const sd of sides) {
        const x0 = sd === 0 ? 0 : cw - bw;
        ctx.fillStyle = p.barColor; ctx.fillRect(x0, 0, bw, ch);
        // thin edge line towards the picture
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(sd === 0 ? x0 + bw - Math.max(1, 2 * k) : x0, 0, Math.max(1, 2 * k), ch);
        ctx.fillStyle = p.holeColor;
        for (let i = 0; i < n * nat.h + 1; i++) {
          const cy = (i + 0.5) * pitch, cx = x0 + bw / 2;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(cx - hw / 2, cy - hh / 2, hw, hh, rr); else ctx.rect(cx - hw / 2, cy - hh / 2, hw, hh);
          ctx.fill();
        }
      }
      return cv;
    }
    return cv;
  }

  /** PNG data URLs for the exporter: { 'clipId:part': dataURL } (rendered at most at 1080p, FFmpeg scales up) */
  async function toImages(c, W, H) {
    const k = Math.min(1, 1080 / Math.min(W, H));
    const w = Math.round(W * k), h = Math.round(H * k);
    const out = {};
    for (const q of SC.core.overlayParts(c)) {
      const cv = document.createElement('canvas');
      renderPart(cv, c, w, h, q.part);
      out[c.id + ':' + q.part] = cv.toDataURL('image/png');
    }
    return out;
  }

  SC.overlay = { renderPart, toImages };
})();
