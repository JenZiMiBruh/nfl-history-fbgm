// NFL History site: the game's jersey cards (JerseyNumber.tsx in the mod), drawn for the site. Each team's real home
// jersey of that season, in that era's cut, sleeve and side designs and number font, with the name on the back.
// Data: assets/jerseys-data.js (tools/build_site_jerseys.mjs). Load that first.
// NFLJersey.svg({ tid, season, num, name, w, colors }) returns the SVG. Numbers are centered by their ink once the
// team's font has loaded, so any jersey added to the page is fitted again then.
(() => {
  const D = window.NFL_JERSEYS;
  const BASE = new URL('.', document.currentScript ? document.currentScript.src : location.href).href;
  const FONTS = {
    block: 'saira.woff2', condensed: 'oswald.woff2', rounded: 'nunito.woff2', angular: 'chakra.woff2', boxy: 'squada.woff2',
    'rounded-modern': 'russo.woff2', modern: 'teko.woff2', det: 'det.ttf', jax: 'jax.ttf', lac: 'lac.ttf', mia: 'mia.ttf',
    min: 'min.ttf', sea: 'sea.ttf', tb: 'tb.ttf',
  };
  const FALLBACK = "'Arial Black', Impact, 'Helvetica Neue', Arial, sans-serif";
  const familyOf = style => `"NflJersey-${FONTS[style] ? style : 'block'}", ${FALLBACK}`;
  const css = document.createElement('style');
  css.textContent = Object.entries(FONTS).map(([s, f]) => `@font-face{font-family:"NflJersey-${s}";src:url("${BASE}fonts/jersey/${f}");font-display:block}`).join('');
  document.head.append(css);

  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const luminance = hex => {
    const m = /^#?([\da-f]{6}|[\da-f]{3})$/i.exec(String(hex).trim());
    if (!m) return 0.5;
    let h = m[1]; if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const ch = [0, 2, 4].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  // The real home jersey of a franchise (tid) in a real season: the era in force that season
  function real(tid, season) {
    const eras = D && D.teams[tid];
    if (!eras || !eras.length) return undefined;
    let pick = eras[0];
    for (const e of eras) if (e[0] <= season) pick = e;
    return pick[1];
  }

  // The ink box of text at 40px in a font (what the digits actually cover), with the characters set `gap` apart.
  // Only kept once the font has loaded.
  const loaded = new Set(), cache = new Map();
  let ctx;
  function measureInk(text, family, gap = 0) {
    const key = `${family}|${gap}|${text}`;
    if (cache.has(key)) return cache.get(key);
    ctx ??= document.createElement('canvas').getContext('2d');
    let out;
    if (ctx) {
      ctx.font = `40px ${family}`;
      let left, right, top, bottom, xs;
      if (gap > 0) {
        xs = []; left = Infinity; right = -Infinity; top = Infinity; bottom = -Infinity;
        let prev;
        for (const c of text) {
          const m = ctx.measureText(c);
          const x = prev === undefined ? 0 : prev + gap + m.actualBoundingBoxLeft;
          xs.push(x);
          left = Math.min(left, x - m.actualBoundingBoxLeft); right = Math.max(right, x + m.actualBoundingBoxRight);
          top = Math.min(top, -m.actualBoundingBoxAscent); bottom = Math.max(bottom, m.actualBoundingBoxDescent);
          prev = x + m.actualBoundingBoxRight;
        }
      } else {
        const m = ctx.measureText(text);
        left = -m.actualBoundingBoxLeft; right = m.actualBoundingBoxRight; top = -m.actualBoundingBoxAscent; bottom = m.actualBoundingBoxDescent;
      }
      if (right > left && bottom > top) {
        // optical center: halfway between the ink box's center and the ink's center of weight
        let cx = (left + right) / 2;
        const cw = Math.ceil(right - left) + 4, chh = Math.ceil(bottom - top) + 4, cv = ctx.canvas;
        cv.width = cw; cv.height = chh; ctx.font = `40px ${family}`; ctx.fillStyle = '#000';
        if (xs) [...text].forEach((c, i) => ctx.fillText(c, 2 - left + xs[i], 2 - top)); else ctx.fillText(text, 2 - left, 2 - top);
        try {
          const px = ctx.getImageData(0, 0, cw, chh).data;
          let sum = 0, sumX = 0;
          for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) { const a = px[(y * cw + x) * 4 + 3]; sum += a; sumX += a * x; }
          if (sum > 0) cx = (cx + (sumX / sum + left - 2 + 0.5)) / 2;
        } catch {}
        out = { w: right - left, h: bottom - top, cx, cy: (top + bottom) / 2, xs };
      }
    }
    out ??= { w: Math.max(text.length, 1) * 24, h: 29, cx: Math.max(text.length, 1) * 12, cy: -14.5 };
    if (loaded.has(family)) cache.set(key, out);
    return out;
  }
  const fit = (ink, x, y, w, h) => { const s = Math.min(w / ink.w, h / ink.h); return `translate(${x} ${y}) scale(${s.toFixed(3)}) translate(${(-ink.cx).toFixed(2)} ${(-ink.cy).toFixed(2)})`; };
  // A long name keeps its height and gets narrower, down to 42% width; only past that does it shrink
  const nameFit = ink => {
    const W = 56, sy = 10.5 / ink.h;
    let sx = Math.min(sy, W / ink.w), ky = sy;
    if (sx < sy * 0.42) ky = sx / 0.42;
    sx = Math.min(sx, W / ink.w);
    return `translate(50 28.5) scale(${sx.toFixed(3)} ${ky.toFixed(3)}) translate(${(-ink.cx).toFixed(2)} ${(-ink.cy).toFixed(2)})`;
  };
  const digitSpans = (num, ink) => ink.xs ? [...num].map((c, i) => `<tspan x="${ink.xs[i].toFixed(2)}">${esc(c)}</tspan>`).join('') : esc(num);

  let uidN = 0;
  // The back of the jersey, like the game's card: number, name over it, that era's sleeves and sides
  function svg({ tid, season, num = '', name = '', w = 80, colors } = {}) {
    num = String(num ?? '');
    const r = tid != null && season ? real(tid, season) : tid != null ? real(tid, 9999) : undefined;
    const c = colors || ['#555555', '#ffffff', '#999999'];
    const body = r ? r.body : c[0];
    let fill = r ? r.numberFill : c[1];
    let stroke = r ? (r.numberOutline ?? body) : c[2];
    if (!r && contrast(body, fill) < 2.2) fill = luminance(body) > 0.4 ? '#111111' : '#ffffff';
    if (!r && contrast(fill, stroke) < 1.5) stroke = luminance(fill) > 0.4 ? '#111111' : '#ffffff';
    const c1 = r ? r.stripe1 : c[1], c2 = r ? r.stripe2 : c[2];
    const trim = contrast(body, c1) >= 1.4 ? c1 : fill;
    const stripe = contrast(body, c2) >= 1.4 ? c2 : trim;
    const light = luminance(body) > 0.5;
    const cut = r ? r.cut : 'modern';
    const shape = D ? D.cuts[cut].back : '';
    const designs = D ? [...(D.designs[`sleeve|${r ? r.sleeve : 'stripes'}|${cut}`] || []), ...(D.designs[`sides|${r ? r.sides : 'none'}|${cut}`] || [])] : [];
    const family = familyOf(r ? r.font : 'block');
    const fam = esc(family);
    const k = 'nj' + (++uidN);
    const grad = r && r.numberGradient;
    const paint = grad ? `url(#${k}g)` : fill;
    const inner = r && r.numberInner;
    const oScale = (r && r.outlineScale) || 1;
    const ink = measureInk(num, family, 5);
    // stitched twill: an outline layer (two-tone where the team wore it), then the fill on top
    const twill = (box, sw0) => {
      const sw = sw0 * oScale, t = esc(num);
      const spans = digitSpans(num, ink);
      return `<g class="njn" data-t="${t}" data-f="${fam}" data-g="5" data-b="${box.join(' ')}" transform="${fit(ink, ...box)}">
        <text font-size="40" font-family="${fam}" fill="${stroke}" stroke="${stroke}" stroke-width="${inner ? sw * 1.9 : sw}" stroke-linejoin="round">${spans}</text>
        ${inner ? `<text font-size="40" font-family="${fam}" fill="${inner}" stroke="${inner}" stroke-width="${sw}" stroke-linejoin="round">${spans}</text>` : ''}
        <text font-size="40" font-family="${fam}" fill="${paint}">${spans}</text></g>`;
    };
    // TV numbers on the sleeves, where that era had them
    let sleeves = '';
    if (r && r.sleeveMark === 'tv' && num && D) {
      const s = D.cuts[cut][r.sleeve === 'plain' ? 'spot50' : 'spot75'];
      sleeves = [1, -1].map(side => `<g transform="translate(${side === 1 ? s.x : 100 - s.x} ${s.y}) rotate(${side * s.angle})">${twill([0, 0, 7.5, 4.6], 4)}</g>`).join('');
    }
    const nm = r && r.nameOnBack === false ? '' : String(name || '').toUpperCase().trim();
    let nameSvg = '';
    if (nm) {
      const ni = measureInk(nm, family);
      const nc = (r && r.nameColor) || fill;
      nameSvg = `<g class="njm" data-t="${esc(nm)}" data-f="${fam}" transform="${nameFit(ni)}"><text font-size="40" font-family="${fam}" fill="${nc}" stroke="${contrast(nc, body) < 3 ? stroke : 'none'}" stroke-width="2.4" paint-order="stroke" stroke-linejoin="round">${esc(nm)}</text></g>`;
    }
    return `<svg class="njersey" viewBox="0 -1 100 112" width="${w}" height="${(w * 1.12).toFixed(1)}" style="overflow:visible" aria-hidden="true">
      <defs>${grad ? `<linearGradient id="${k}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.15" stop-color="${grad[0]}"/><stop offset="0.95" stop-color="${grad[1]}"/></linearGradient>` : ''}
        <clipPath id="${k}c"><path d="${shape}"/></clipPath>
        <pattern id="${k}m" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="0.55" fill="${light ? '#000' : '#fff'}" opacity="0.07"/></pattern>
        <linearGradient id="${k}s" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity="0.24"/><stop offset="0.25" stop-color="#000" stop-opacity="0"/><stop offset="0.75" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.24"/></linearGradient>
        <linearGradient id="${k}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.2"/><stop offset="0.3" stop-color="#fff" stop-opacity="0"/><stop offset="0.85" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient></defs>
      <path d="${shape}" fill="#000" opacity="0.18" transform="translate(1.5 2.5)"/>
      <path d="${shape}" fill="${body}"/>
      <g clip-path="url(#${k}c)">
        ${designs.map(([role, d]) => `<path d="${d}" fill="${role === 'trim' ? trim : role === 'stripe' ? stripe : body}"/>`).join('')}
        ${sleeves}
        ${cut !== 'classic' ? `<rect width="100" height="112" fill="url(#${k}m)"/>` : ''}
        ${cut === 'modern' ? '<path d="M31 42 Q35 72 32 107 M69 42 Q65 72 68 107" fill="none" stroke="#000" stroke-opacity="0.13" stroke-width="0.8"/>' : ''}
        <rect width="100" height="112" fill="url(#${k}s)"/><rect width="100" height="112" fill="url(#${k}h)"/>
        <path d="M20 103.5 L80 103.5" stroke="#000" stroke-opacity="0.14" stroke-width="1"/>
      </g>
      <path d="M36 9 Q50 14 64 9" fill="none" stroke="${trim}" stroke-width="${cut === 'classic' ? 4.4 : cut === 'nineties' ? 3.2 : 2.4}" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="${shape}" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="1.2" stroke-linejoin="round"/>
      ${nameSvg}
      ${num ? twill([50, 59, 42, 34], 3.4) : ''}
    </svg>`;
  }

  // Once a font is in, center every number and name drawn in it by its real ink
  const pending = new Set();
  function refit(root = document) {
    for (const g of root.querySelectorAll('g.njn, g.njm')) {
      const family = g.dataset.f;
      if (!loaded.has(family)) {
        if (!pending.has(family) && document.fonts) {
          pending.add(family);
          document.fonts.load(`40px ${family}`, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ').then(() => { loaded.add(family); cache.clear(); refit(); }, () => {});
        }
        continue;
      }
      if (g.dataset.done) continue;
      g.dataset.done = '1';
      if (g.classList.contains('njm')) { g.setAttribute('transform', nameFit(measureInk(g.dataset.t, family))); continue; }
      const ink = measureInk(g.dataset.t, family, +g.dataset.g);
      g.setAttribute('transform', fit(ink, ...g.dataset.b.split(' ').map(Number)));
      if (ink.xs) for (const t of g.querySelectorAll('text')) t.querySelectorAll('tspan').forEach((s, i) => s.setAttribute('x', ink.xs[i].toFixed(2)));
    }
  }
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; refit(); }); } };
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  later();

  window.NFLJersey = { svg, real, refit };
})();
