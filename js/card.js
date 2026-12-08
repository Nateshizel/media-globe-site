// The share image: "My 2026 media map". Draws countries and percentages only, never titles,
// channels, artists or dates, so people can post it without sharing their history.
(function (root) {
  'use strict';
  const W = 1080, H = 1350, PAD = 64;
  const TOP = 84, BOTTOM = -58; // latitudes kept on the map (no Antarctica)
  const COL = {
    bg0: '#0a2330', bg1: '#040d13', land: '#17404c', edge: 'rgba(255,255,255,.10)', ink: '#eaf3f4', mute: '#93aeb7', line: '#1d3a46',
    news: { c0: [255, 150, 120], c1: [255, 70, 45], acc: '#ff6a52' },
    music: { c0: [255, 160, 215], c1: [235, 45, 150], acc: '#ff5cb0' },
  };
  const FONT = 'Overpass, system-ui, sans-serif';

  function heat(pal, k) {
    const c = pal.c0.map((v, i) => Math.round(v + (pal.c1[i] - v) * (0.25 + 0.75 * k)));
    return `rgba(${c.join(',')},${0.55 + 0.45 * k})`;
  }

  function drawMap(ctx, x, y, w, h, geo, polyA2, values, pal, world) {
    const px = lng => x + (lng + 180) / 360 * w, py = lat => y + (TOP - Math.max(BOTTOM, Math.min(TOP, lat))) / (TOP - BOTTOM) * h;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 18); ctx.clip();
    ctx.fillStyle = 'rgba(8,34,48,.9)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 1;
    for (let lng = -150; lng <= 150; lng += 30) { ctx.beginPath(); ctx.moveTo(px(lng), y); ctx.lineTo(px(lng), y + h); ctx.stroke(); }
    for (let lat = -30; lat <= 60; lat += 30) { ctx.beginPath(); ctx.moveTo(x, py(lat)); ctx.lineTo(x + w, py(lat)); ctx.stroke(); }
    const max = Math.max(1, ...Object.values(values));
    for (const f of geo.features) {
      const a2 = polyA2(f.properties.name);
      const v = a2 ? values[a2] || 0 : 0;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      ctx.beginPath();
      for (const poly of polys) for (const ring of poly) {
        // Rings that cross the date line (Russia, Fiji) are unwrapped, then drawn a second time one map-width left.
        const lngs = ring.map(p => p[0]), wraps = Math.max(...lngs) - Math.min(...lngs) > 180;
        const pts = wraps ? ring.map(([lng, lat]) => [lng < 0 ? lng + 360 : lng, lat]) : ring;
        for (const shift of wraps ? [0, -360] : [0]) {
          pts.forEach(([lng, lat], i) => i ? ctx.lineTo(px(lng + shift), py(lat)) : ctx.moveTo(px(lng + shift), py(lat)));
          ctx.closePath();
        }
      }
      ctx.fillStyle = v ? heat(pal, Math.sqrt(v / max)) : COL.land;
      ctx.fill('evenodd');
      ctx.strokeStyle = v ? 'rgba(255,220,210,.35)' : COL.edge; ctx.lineWidth = 0.8; ctx.stroke();
    }
    // Places too small to have a shape on the map get a dot.
    for (const [a2, v] of Object.entries(values)) {
      const c = world[a2];
      if (!c || c.poly) continue;
      ctx.beginPath(); ctx.arc(px(c.lng), py(c.lat), 5 + 6 * Math.sqrt(v / max), 0, Math.PI * 2);
      ctx.fillStyle = heat(pal, Math.sqrt(v / max)); ctx.fill();
    }
    ctx.restore();
  }

  function fitText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
    return text + '…';
  }

  // sections: [{mode:'news'|'music', label, ranked:[[a2,n]], total, unitPlural, months}]
  async function draw(canvas, o) {
    try { await Promise.all(['800 80px Overpass', '600 30px Overpass', '400 26px Overpass'].map(f => document.fonts.load(f))); } catch (e) {}
    const ctx = canvas.getContext('2d');
    canvas.width = W; canvas.height = H;
    const g = ctx.createRadialGradient(W * 0.45, H * 0.35, 50, W * 0.5, H * 0.5, H * 0.8);
    g.addColorStop(0, COL.bg0); g.addColorStop(1, COL.bg1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // stars
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    for (let i = 0; i < 90; i++) { ctx.globalAlpha = 0.15 + rnd() * 0.5; ctx.fillRect(rnd() * W, rnd() * H, 1.6, 1.6); }
    ctx.globalAlpha = 1;
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = COL.mute; ctx.font = `600 24px ${FONT}`;
    ctx.fillText((o.siteName || 'Media Globe').toUpperCase().split('').join(' '), PAD, 92);
    ctx.fillStyle = COL.ink; ctx.font = `800 84px ${FONT}`;
    ctx.fillText(`My ${o.year} media map`, PAD, 186);

    const one = o.sections.length === 1;
    o.sections.forEach((s, si) => {
      const pal = COL[s.mode];
      const y0 = one ? 220 : 226 + si * 490;
      ctx.fillStyle = pal.acc; ctx.font = `600 ${one ? 40 : 34}px ${FONT}`;
      ctx.fillText(s.label, PAD, y0 + (one ? 44 : 36));
      const mapY = y0 + (one ? 78 : 58), mapW = W - PAD * 2, mapH = Math.round(mapW * (TOP - BOTTOM) / 360);
      const values = Object.fromEntries(s.ranked);
      drawMap(ctx, PAD, mapY, mapW, one ? mapH : 330, o.geo, o.polyA2, values, pal, o.world);
      const name = a2 => (o.world[a2] || {}).name || a2;
      if (one) {
        let y = mapY + mapH + 74;
        const maxN = s.ranked.length ? s.ranked[0][1] : 1;
        s.ranked.slice(0, 5).forEach(([a2, n], i) => {
          ctx.fillStyle = COL.mute; ctx.font = `800 34px ${FONT}`; ctx.fillText(String(i + 1), PAD, y);
          ctx.fillStyle = COL.ink; ctx.font = `600 38px ${FONT}`; ctx.fillText(fitText(ctx, name(a2), 380), PAD + 50, y);
          const bx = PAD + 450, bw = 380 * n / maxN;
          const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
          grad.addColorStop(0, `rgb(${pal.c0.join(',')})`); grad.addColorStop(1, pal.acc);
          ctx.fillStyle = grad; ctx.beginPath(); ctx.roundRect(bx, y - 24, Math.max(10, bw), 20, 10); ctx.fill();
          ctx.fillStyle = COL.ink; ctx.font = `800 38px ${FONT}`; ctx.textAlign = 'right';
          ctx.fillText(Math.round(n / s.total * 100) + '%', W - PAD, y); ctx.textAlign = 'left';
          y += 66;
        });
        if (!s.ranked.length) { ctx.fillStyle = COL.mute; ctx.font = `400 30px ${FONT}`; ctx.fillText('Nothing placed on the map for this year yet.', PAD, y); }
      } else {
        const y = mapY + 330 + 52;
        let x = PAD;
        s.ranked.slice(0, 3).forEach(([a2, n], i) => {
          ctx.font = `600 32px ${FONT}`; ctx.fillStyle = COL.ink;
          const label = fitText(ctx, name(a2), 300);
          ctx.fillText(label, x, y); x += ctx.measureText(label).width + 10;
          ctx.font = `800 32px ${FONT}`; ctx.fillStyle = pal.acc;
          const p = Math.round(n / s.total * 100) + '%'; ctx.fillText(p, x, y); x += ctx.measureText(p).width + 34;
        });
      }
    });
    // footer: totals only
    ctx.fillStyle = COL.mute; ctx.font = `400 28px ${FONT}`;
    const bits = o.sections.map(s => `${s.total.toLocaleString()} ${s.unitPlural}, ${s.ranked.length} countries`);
    ctx.fillText(bits.join('  ·  '), PAD, H - 92);
    ctx.fillStyle = COL.ink; ctx.font = `600 28px ${FONT}`;
    ctx.fillText(o.siteUrl ? `Make yours at ${o.siteUrl}` : 'Made privately in my browser', PAD, H - 50);
  }

  root.MGCard = { draw, W, H };
})(window);
