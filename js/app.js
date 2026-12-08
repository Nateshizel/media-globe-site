// Media Globe (public): welcome screen, reading exports, the globe, news-source editor,
// artist fixes and the share image. Everything happens in this browser.
(function () {
'use strict';
const SITE = window.MG_SITE || { name: 'Media Globe', url: '' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = x => Math.round(x * 100) + '%';
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const getJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };
document.querySelectorAll('.site-name').forEach(e => { e.textContent = SITE.name; });

// ---------- state ----------
const S = { res: null, demo: false, model: null, news: [], mitems: [], plays: [], months: [], m: 0, sel: null, about: true, listen: true, mode: 'news' };
const D = { world: null, geo: null, poly: {}, newsList: null, artists: null, demoArtists: null };
const info = a2 => (D.world && D.world[a2]) || null;
const polyA2 = name => D.poly[name] || null;
const isMusic = () => S.mode === 'music';
const ACT = () => isMusic() ? S.mitems : S.news;
const UNIT = () => isMusic() ? ['play', 'plays', 'music'] : ['news item', 'news items', 'news'];
const multiYear = () => S.months.length > 1 && S.months[0].slice(0, 4) !== S.months[S.months.length - 1].slice(0, 4);
const mName = k => MONL[+k.slice(5) - 1] + (multiYear() ? ' ' + k.slice(0, 4) : '');
const mShort = k => MON[+k.slice(5) - 1] + (multiYear() ? ' ’' + k.slice(2, 4) : '');
const fmtDate = iso => { const d = new Date(iso); return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); };

// ---------- static data (loaded once) ----------
let baseLoad = null;
function loadBase() {
  return baseLoad || (baseLoad = Promise.all([getJSON('rules/countries.json'), getJSON('data/world.json'), getJSON('data/news_channels.json')])
    .then(([rules, world, list]) => {
      MGGeo.useRules(rules); D.world = world; D.newsList = list;
      for (const [a2, c] of Object.entries(world)) if (c.poly) D.poly[c.poly] = a2;
    }));
}
async function loadArtists() {
  if (!D.artists) { try { D.artists = await getJSON('data/artists.json'); } catch (e) { D.artists = { artists: {}, ignore: [] }; } }
  return D.artists;
}

// ---------- welcome: tabs, drop zone ----------
for (const [t, p] of [['tYT', 'gYT'], ['tSP', 'gSP']]) $(t).addEventListener('click', () => {
  for (const [t2, p2] of [['tYT', 'gYT'], ['tSP', 'gSP']]) { $(t2).setAttribute('aria-selected', t2 === t); $(p2).hidden = p2 !== p; }
  document.documentElement.style.setProperty('--acc', t === 'tSP' ? 'var(--listen)' : 'var(--hot)');
});
const status = (msg, err) => { const s = $('status'); s.textContent = msg; s.classList.toggle('err', !!err); };
$('files').addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) S.merge = false; if (fs.length) readFiles(fs.map(f => ({ name: f.webkitRelativePath || f.name, blob: f }))); });
const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) document.addEventListener(ev, e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.classList.add('over'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
document.addEventListener('drop', async e => {
  e.preventDefault(); drop.classList.remove('over');
  const items = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  let files = [];
  if (items.length) { for (const it of items) files = files.concat(await walk(it, '')); }
  else files = [...e.dataTransfer.files].map(f => ({ name: f.name, blob: f }));
  if (files.length) readFiles(files);
});
// A dropped folder (an unzipped export): collect only files we can read.
async function walk(entry, path) {
  if (entry.isFile) {
    if (!MGIngest.kindOf(path + entry.name)) return [];
    const f = await new Promise((ok, no) => entry.file(ok, no));
    return [{ name: path + entry.name, blob: f }];
  }
  const reader = entry.createReader(); let out = [], batch;
  do { batch = await new Promise((ok, no) => reader.readEntries(ok, no)); for (const c of batch) out = out.concat(await walk(c, path + entry.name + '/')); } while (batch.length);
  return out;
}

let busy = false;
async function readFiles(files) {
  if (busy) return; busy = true;
  showWelcome(); status('Reading your files on this device…');
  try {
    await loadBase();
    let res;
    try { res = await inWorker(files); } catch (err) { if (err.noWorker) res = await MGIngest.ingest(files, status); else throw err; }
    if (!res.yt.length && !res.sp.length) {
      const what = res.ignored.length ? ` (${res.ignored.slice(0, 3).join(', ')}${res.ignored.length > 3 ? '…' : ''})` : '';
      throw new Error(`We didn't find watch or listening history in those files${what}. Look for the Takeout or my_spotify_data zip, or watch-history.json / Streaming_History_Audio_*.json inside it.`);
    }
    // Adding files to what's already loaded (e.g. Spotify after YouTube) keeps both.
    if (S.merge && S.res && !S.demo) {
      const keepYT = !res.yt.length, keepSP = !res.sp.length;
      if (keepYT) res.yt = S.res.yt;
      if (keepSP) { res.sp = S.res.sp; res.spAcct = S.res.spAcct; }
    }
    res.loadedAt = new Date().toISOString();
    S.demo = false; S.res = res;
    if ($('keep').checked) MGStore.put('history', res); else MGStore.del('history');
    await openGlobe();
    if (res.undated) status(`${res.undated.toLocaleString()} entries had dates we could not read. Choosing JSON in Takeout avoids this.`);
  } catch (err) {
    status('Could not read that: ' + (err.message || err), true);
  } finally { busy = false; S.merge = false; }
}
function inWorker(files) {
  return new Promise((ok, no) => {
    let w;
    try { w = new Worker('js/worker.js'); } catch (e) { const er = new Error('no worker'); er.noWorker = true; return no(er); }
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'log') status(d.msg);
      else { w.terminate(); d.type === 'done' ? ok(d.res) : no(new Error(d.msg)); }
    };
    w.onerror = e => { w.terminate(); const er = new Error(e.message || 'worker failed'); er.noWorker = true; no(er); };
    w.postMessage({ files });
  });
}

$('demo').addEventListener('click', async () => {
  if (busy) return; busy = true; status('Loading the sample…');
  try {
    await loadBase();
    const [yt, sp, arts] = await Promise.all([getJSON('demo/watch-history.json'), getJSON('demo/Streaming_History_Audio_2026.json'), getJSON('demo/artists.json')]);
    const sink = { yt: [], sp: [], used: [], undated: 0 };
    MGIngest.fromTakeout(yt, sink); MGIngest.fromSpotify(sp, sink);
    sink.yt.sort((a, b) => a.t < b.t ? -1 : 1); sink.sp.sort((a, b) => a.t < b.t ? -1 : 1);
    D.demoArtists = arts; S.demo = true; S.res = sink;
    await openGlobe();
  } catch (err) { status('Could not load the sample: ' + err.message, true); } finally { busy = false; }
});

// Saved globe from an earlier visit
MGStore.get('history').then(res => {
  if (!res || !res.yt) return;
  $('resume').hidden = false;
  $('resumeBtn').onclick = async () => { await loadBase(); S.res = res; S.demo = false; await openGlobe(); };
});
$('forgetBtn').addEventListener('click', async () => { await MGStore.forgetAll(); $('resume').hidden = true; status('Forgotten. Nothing from your history is stored in this browser now.'); });

// ---------- build the model from loaded events ----------
function newsEdits() { return MGStore.getLocal('news-edits', { add: [], remove: [] }); }
function artistFixes() { return MGStore.getLocal('artist-fixes', {}); }
async function rebuild() {
  const matcher = MGModel.newsMatcher(D.newsList, newsEdits());
  S.matcher = matcher;
  const needArtists = S.res.yt.some(e => e.m) || S.res.sp.some(p => !p.ep);
  let origins = {}, ignore = [];
  if (S.demo) origins = { ...D.demoArtists };
  else if (needArtists) { const a = await loadArtists(); origins = { ...a.artists }; ignore = a.ignore || []; }
  Object.assign(origins, artistFixes());
  S.model = MGModel.build(S.res, { isNews: matcher.isNews, origins, ignore, world: D.world });
  S.news = S.model.news; S.mitems = S.model.music; S.plays = S.model.plays;
}

// ---------- screens ----------
function showWelcome() { $('app').hidden = true; $('welcome').hidden = false; }
async function openGlobe() {
  status('Placing everything on the map…');
  await rebuild();
  $('welcome').hidden = true; $('app').hidden = false;
  status('');
  initGlobe();
  const want = location.hash === '#music' ? 'music' : location.hash === '#news' ? 'news' : (S.news.length || !S.mitems.length ? 'news' : 'music');
  $('mMusic').disabled = !S.mitems.length; $('mNews').disabled = !S.news.length && !!S.mitems.length;
  $('mMusic').title = S.mitems.length ? '' : 'Add your Spotify export, or a Takeout with YouTube Music, to see your music';
  setMode(want === 'music' && !S.mitems.length ? 'news' : want, false, false);
  const span = S.months.length ? `${mName(S.months[0])} to ${mName(S.months[S.months.length - 1])}` : '';
  $('sub').textContent = (S.demo ? 'Sample data' : 'Your history') + (span ? ', ' + span : '');
  if (!noGL) G.pointOfView({ lat: 30, lng: 20, altitude: innerWidth < 600 ? 2.9 : 2.3 }, 0);
  scrollTo(0, 0);
}
$('homeBtn').addEventListener('click', () => { stop(); S.res = null; showWelcome(); MGStore.get('history').then(r => { $('resume').hidden = !r; }); scrollTo(0, 0); });
$('addFiles').addEventListener('click', () => { S.merge = true; $('files').click(); });

// ---------- months ----------
function setMonths(keepPeriod) {
  const cur = S.m ? S.months[S.m - 1] : null;
  S.months = [...new Set(ACT().map(i => i.month).concat(S.plays.map(p => p.month)))].sort();
  // Fill gaps so the timeline is even.
  if (S.months.length > 1) {
    const all = []; let [y, m] = S.months[0].split('-').map(Number);
    const end = S.months[S.months.length - 1];
    for (let k = ''; k !== end && all.length < 600;) { k = `${y}-${String(m).padStart(2, '0')}`; all.push(k); if (++m > 12) { m = 1; y++; } }
    S.months = all;
  }
  const i = cur ? S.months.indexOf(cur) : -1;
  S.m = keepPeriod && (S.m === 0 || i >= 0) ? (S.m === 0 ? 0 : i + 1) : (S.months.length > 12 ? 0 : (S.months.length ? Math.max(1, S.months.length - 1) : 0));
}
const inP = month => S.m === 0 || month === S.months[S.m - 1];
const periodLabel = () => S.m === 0 ? 'All months' : mName(S.months[S.m - 1]);
const lp = () => S.m === 0 ? 'all months' : periodLabel();

function agg() {
  const items = ACT().filter(i => inP(i.month));
  const by = {};
  for (const i of items) for (const t of i.tags) by[t] = (by[t] || 0) + 1;
  const loc = {};
  for (const p of S.plays) if (inP(p.month)) { const L = loc[p.loc.key] || (loc[p.loc.key] = { ...p.loc, min: 0, n: 0 }); L.min += p.min; L.n++; }
  return { items, by, ranked: Object.entries(by).sort((a, b) => b[1] - a[1]), locs: Object.values(loc).sort((a, b) => b.min - a.min) };
}

// ---------- globe ----------
const el = $('globe');
let G = null, noGL = false, A = null, hover = null, ctl = null;
const STUB = new Proxy(function () {}, { get: (t, k) => k === 'controls' ? () => ({}) : () => STUB });
function initGlobe() {
  if (G) return;
  try {
    if (typeof Globe !== 'function') throw new Error('globe library missing');
    G = new Globe(el, { animateIn: !reduce })
      .backgroundColor('rgba(0,0,0,0)')
      .globeImageUrl('img/earth.jpg').bumpImageUrl('img/topology.png').backgroundImageUrl('img/stars.jpg')
      .showGraticules(false).atmosphereColor('#6cc8ff').atmosphereAltitude(0.25)
      .polygonSideColor(() => 'rgba(0,0,0,0)')
      .polygonStrokeColor(f => { const a2 = polyA2(f.properties.name); return a2 && A && A.by[a2] && S.about ? (isMusic() ? 'rgba(255,190,230,.75)' : 'rgba(255,190,175,.75)') : 'rgba(255,255,255,.16)'; })
      .polygonsTransitionDuration(400).pointsMerge(false).pointsTransitionDuration(500)
      .pointLat('lat').pointLng('lng').pointAltitude('alt').pointRadius('r').pointColor('color')
      .ringLat('lat').ringLng('lng').ringMaxRadius('max').ringPropagationSpeed(1.6).ringRepeatPeriod(1600)
      .ringColor(d => t => d.kind === 'l' ? `rgba(134,227,195,${(1 - t) * .8})` : isMusic() ? `rgba(255,92,176,${(1 - t) * .9})` : `rgba(255,106,82,${(1 - t) * .9})`)
      .labelLat('lat').labelLng('lng').labelText('text').labelSize('size').labelDotRadius(0).labelColor('color').labelAltitude('alt').labelResolution(2);
    const mat = G.globeMaterial(); if (mat.specular) mat.specular.set('#2a4a66'); if ('shininess' in mat) mat.shininess = 14; if ('bumpScale' in mat) mat.bumpScale = 6;
    $('loading').remove();
  } catch (err) {
    G = STUB; noGL = true; console.error(err);
    $('loading').textContent = 'This browser could not draw the 3D globe (WebGL is off). The lists still work.';
  }
  ctl = G.controls(); ctl.autoRotate = !reduce; ctl.autoRotateSpeed = 0.35;
  el.addEventListener('pointerdown', () => { ctl.autoRotate = false; }, { passive: true });
  new ResizeObserver(() => { if (!noGL) G.width(el.clientWidth).height(el.clientHeight); }).observe(el);
  G.polygonCapColor(heat)
    .polygonAltitude(f => { const a2 = polyA2(f.properties.name); return (S.sel && S.sel.type === 'c' && a2 && S.sel.key === a2) ? 0.03 : f === hover ? 0.018 : 0.006; })
    .polygonLabel(f => {
      const a2 = polyA2(f.properties.name), r = a2 && info(a2), n = a2 && A ? (A.by[a2] || 0) : 0, u = UNIT();
      return `<b>${esc(r ? r.name : f.properties.name)}</b><br>${n ? n.toLocaleString() + ' ' + (n > 1 ? u[1] : u[0]) + ' · ' + esc(periodLabel()) : isMusic() ? 'No artists from here' : 'Nothing tagged here'}`;
    })
    .onPolygonHover(f => { hover = f; el.style.cursor = f ? 'pointer' : ''; G.polygonCapColor(heat).polygonAltitude(G.polygonAltitude()); })
    .onPolygonClick(f => { const a2 = polyA2(f.properties.name); if (a2) select({ type: 'c', key: a2 }); })
    .onPointClick(p => select(p.kind === 'l' ? { type: 'l', key: p.key } : { type: 'c', key: p.key }))
    .pointLabel(p => p.kind === 'l' ? `<b>${esc(p.name)}</b><br>${Math.round(p.min / 60 * 10) / 10} hours listened` : `<b>${esc(p.name)}</b><br>${p.n.toLocaleString()} ${UNIT()[1]}`);
  getJSON('data/world.geo.json').then(geo => { D.geo = geo; G.polygonsData(geo.features); });
}
function heat(f) {
  if (!A) return 'rgba(0,0,0,0)';
  const a2 = polyA2(f.properties.name);
  const n = a2 && S.about ? (A.by[a2] || 0) : 0;
  const max = A.ranked.length ? A.ranked[0][1] : 1;
  const sel = S.sel && S.sel.type === 'c' && a2 && S.sel.key === a2;
  if (!n) return sel ? 'rgba(255,255,255,.28)' : f === hover ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,0)';
  const k = Math.sqrt(n / max);
  const c0 = isMusic() ? [255, 160, 215] : [255, 150, 120], c1 = isMusic() ? [235, 45, 150] : [255, 70, 45];
  const c = c0.map((v, i) => Math.round(v + (c1[i] - v) * (0.25 + 0.75 * k)));
  return `rgba(${c.join(',')},${sel || f === hover ? 0.85 : 0.22 + 0.5 * k})`;
}
function drawGlobe() {
  const maxC = A.ranked.length ? A.ranked[0][1] : 1, maxL = A.locs.length ? A.locs[0].min : 1;
  const pts = [], rings = [], labels = [];
  if (S.about) A.ranked.forEach(([a2, n], i) => {
    const r = info(a2); if (!r) return;
    const k = Math.sqrt(n / maxC);
    pts.push({ kind: 'c', key: a2, name: r.name, n, lat: r.lat, lng: r.lng, alt: 0.02 + 0.28 * k, r: 0.35 + 0.9 * k, color: isMusic() ? '#ff5cb0' : '#ff6a52' });
    if (i < 6) rings.push({ kind: 'c', lat: r.lat, lng: r.lng, max: 2 + 6 * k });
    if (i < 5) labels.push({ lat: r.lat, lng: r.lng, text: r.name, size: 0.9 + 0.7 * k, color: '#fff4f0', alt: 0.03 + 0.28 * k });
  });
  if (S.listen) A.locs.forEach((L, i) => {
    const k = Math.sqrt(L.min / maxL);
    pts.push({ kind: 'l', key: L.key, name: L.city, min: L.min, lat: L.lat, lng: L.lng, alt: 0.012, r: 0.3 + 0.7 * k, color: '#86e3c3' });
    if (i === 0 || (S.sel && S.sel.type === 'l' && S.sel.key === L.key)) rings.push({ kind: 'l', lat: L.lat, lng: L.lng, max: 2.5 });
    if (i < 4 && !(S.about && pts.some(p => p.kind === 'c' && Math.abs(p.lat - L.lat) < 3 && Math.abs(p.lng - L.lng) < 3))) labels.push({ lat: L.lat, lng: L.lng, text: L.city, size: 0.8, color: '#c9f5e6', alt: 0.02 });
  });
  G.pointsData(pts).ringsData(reduce ? [] : rings).labelsData(labels).polygonCapColor(heat).polygonStrokeColor(G.polygonStrokeColor()).polygonAltitude(G.polygonAltitude());
}

// ---------- panel ----------
function renderPanel() {
  const { items, ranked, locs } = A, total = items.length;
  const vids = items.filter(i => i.kind === 'video').length, eps = items.filter(i => i.kind === 'episode').length;
  const hrs = locs.reduce((s, l) => s + l.min, 0) / 60;
  const artists = isMusic() ? new Set(items.map(i => i.key)).size : 0;
  const placed = isMusic() ? items.filter(i => i.tags.length).length : 0;
  const tagged = !isMusic() ? items.filter(i => i.tags.length).length : 0;
  $('stats').innerHTML = (isMusic()
    ? [[total, 'songs played'], [artists, 'artists'], [ranked.length, 'countries'], [total ? pct(placed / total) : '0%', 'with a known origin']]
    : [[vids, 'news videos'], [eps, 'podcast episodes'], [ranked.length, 'countries'], [total ? pct(tagged / total) : '0%', 'name a country']])
    .map(([v, l]) => `<div><b>${v.toLocaleString()}</b>${l}</div>`).join('');
  const top = ranked[0];
  let find = (isMusic() ? 'No artists placed in ' : 'Nothing tagged in ') + esc(lp()) + '.', note = '';
  if (!ACT().length) find = isMusic() ? 'No music in these files.' : 'No news found yet. Open News sources to choose which channels count.';
  if (top) {
    const r = info(top[0]), share = top[1] / total, U = UNIT();
    if (S.m === 0) find = `Since ${esc(mName(S.months[0]))}, <em>${esc(r.name)}</em> ${isMusic() ? 'is where most of your music comes from' : 'got the most of your attention'}: ${pct(share)} of ${total.toLocaleString()} ${U[1]}.`;
    else {
      const prevKey = S.months[S.m - 2], prev = prevKey ? ACT().filter(i => i.month === prevKey) : [];
      const ps = prev.length ? prev.filter(i => i.tags.includes(top[0])).length / prev.length : null;
      find = `In ${esc(periodLabel())}, <em>${esc(r.name)}</em> ${isMusic() ? 'artists made' : 'took'} ${pct(share)} of your ${U[2]}` + (ps !== null ? (share > ps * 1.25 ? `, up from ${pct(ps)} in ${esc(mName(prevKey))}.` : share < ps * 0.8 ? `, down from ${pct(ps)} in ${esc(mName(prevKey))}.` : `, about the same as ${esc(mName(prevKey))}.`) : '.');
      if (prev.length) {
        let best = null;
        for (const [a2, n] of ranked.slice(0, 12)) { const d = n / total - prev.filter(i => i.tags.includes(a2)).length / prev.length; if (a2 !== top[0] && (!best || d > best[1])) best = [a2, d]; }
        if (best && best[1] > 0.03) note = `Biggest climber: ${esc(info(best[0]).name)}, up ${Math.round(best[1] * 100)} points.`;
      }
    }
  }
  if (isMusic() && top && !note) {
    const t = {}; for (const i of items) if (i.tags[0] === top[0]) t[i.source] = (t[i.source] || 0) + 1;
    const lead = Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => esc(x[0]));
    const second = ranked[1] ? info(ranked[1][0]) : null;
    note = (lead.length ? 'Led by ' + lead.join(', ') + '.' : '') + (second ? ` Next: ${esc(second.name)}, ${pct(ranked[1][1] / total)}.` : '');
  }
  $('find').innerHTML = find;
  $('fnote').innerHTML = note || (S.demo ? 'This is made-up sample data. Load your own files to see yours.' : '');
  const maxC = ranked.length ? ranked[0][1] : 1;
  $('rankH').textContent = (isMusic() ? 'Where your artists are from, ' : 'Countries by share of news, ') + lp();
  $('rank').innerHTML = ranked.slice(0, 10).map(([a2, n]) => `<li><button data-c="${esc(a2)}" class="${S.sel && S.sel.key === a2 ? 'on' : ''}"><span>${esc(info(a2).name)}</span><span class="bar${isMusic() ? ' m' : ''}" style="width:${(n / maxC * 100).toFixed(1)}%"></span><span class="n">${pct(n / total)}</span></button></li>`).join('') || `<li class="empty">No ${UNIT()[1]} in this period.</li>`;
  const maxL = locs.length ? locs[0].min : 1;
  $('lrank').innerHTML = locs.slice(0, 8).map(L => `<li><button data-l="${esc(L.key)}" class="${S.sel && S.sel.key === L.key ? 'on' : ''}"><span>${esc(L.city)}</span><span class="bar l" style="width:${(L.min / maxL * 100).toFixed(1)}%"></span><span class="n">${(L.min / 60).toFixed(L.min < 600 ? 1 : 0)} h</span></button></li>`).join('')
    || `<li class="empty">${S.plays.length ? 'No listening in this period.' : S.res.spAcct ? "Spotify's Account data doesn't record where you listened. Its Extended streaming history does." : 'Comes from your Spotify Extended streaming history.'}</li>`;
  renderFix();
  renderDetail();
}
function renderFix() {
  const box = $('fixBox');
  const list = isMusic() && S.model ? S.model.unknownArtists.slice(0, 12) : [];
  box.hidden = !list.length;
  if (!list.length) return;
  const opts = '<option value="">Pick a country…</option>' + Object.entries(D.world).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([a2, c]) => `<option value="${a2}">${esc(c.name)}</option>`).join('');
  $('fix').innerHTML = list.map(a => `<li><span>${esc(a.name)}<small>${a.n.toLocaleString()} plays</small></span><select data-k="${esc(a.key)}" aria-label="Home country of ${esc(a.name)}">${opts}</select></li>`).join('');
}
$('fix').addEventListener('change', async e => {
  const s = e.target.closest('select'); if (!s || !s.value) return;
  const fixes = artistFixes(); fixes[s.dataset.k] = s.value; MGStore.setLocal('artist-fixes', fixes);
  await rebuild(); setMonths(true); update();
});

function spark(fn, cls) {
  const vals = S.months.map(fn), mx = Math.max(1, ...vals);
  return `<div class="spark ${cls}" style="--n:${vals.length}">${vals.map((v, i) => `<i class="${S.m === 0 || S.m - 1 === i ? 'on' : ''}" style="height:${(v / mx * 100).toFixed(0)}%" title="${v}"></i>`).join('')}</div><div class="sparkx" style="--n:${vals.length}">${S.months.map(k => `<span>${S.months.length > 13 ? (k.slice(5) === '01' ? k.slice(0, 4) : '') : MON[+k.slice(5) - 1].slice(0, innerWidth < 420 ? 1 : 3)}</span>`).join('')}</div>`;
}
function itemLi(i) {
  const t = !S.demo && i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>` : `<span class="t">${esc(i.title)}</span>`;
  return `<li><span class="kind ${i.kind === 'episode' ? 'ep' : ''}">${i.kind === 'episode' ? 'Episode' : 'Video'}</span>${t}<small>${esc(i.source)} · ${fmtDate(i.time)}</small></li>`;
}
function renderDetail() {
  const d = $('detail');
  if (!S.sel) { d.innerHTML = ''; return; }
  const close = '<button class="x" id="close" aria-label="Close">×</button>';
  if (S.sel.type === 'c') {
    const r = info(S.sel.key), list = A.items.filter(i => i.tags.includes(S.sel.key));
    const sp = spark(k => ACT().filter(i => i.month === k && i.tags.includes(S.sel.key)).length, '');
    if (isMusic()) {
      const tally = key => { const t = {}; for (const i of list) { const k = key(i); t[k] = (t[k] || 0) + 1; } return Object.entries(t).sort((a, b) => b[1] - a[1]); };
      const arts = tally(i => i.source), tracks = tally(i => i.title + '\u0000' + i.source);
      const row = (name, n, sub) => `<li><span class="t">${esc(name)}</span><small>${sub ? esc(sub) + ' · ' : ''}${n.toLocaleString()} play${n === 1 ? '' : 's'}</small></li>`;
      d.innerHTML = `<div class="card"><header><div><h3>${esc(r.name)}</h3><p class="note">${list.length.toLocaleString()} play${list.length === 1 ? '' : 's'} by ${arts.length} artist${arts.length === 1 ? '' : 's'} in ${esc(lp())}${A.items.length ? ', ' + pct(list.length / A.items.length) + ' of your music' : ''}</p></div>${close}</header>${sp}
        ${list.length ? `<h2 style="margin-top:14px">Top artists</h2><ul class="items">${arts.slice(0, 10).map(([a, n]) => row(a, n)).join('')}</ul><h2 style="margin-top:14px">Top songs</h2><ul class="items">${tracks.slice(0, 10).map(([k, n]) => { const [t, a] = k.split('\u0000'); return row(t, n, a); }).join('')}</ul>` : `<p class="empty">No artists from ${esc(r.name)} in ${esc(lp())}.</p>`}</div>`;
    } else {
      d.innerHTML = `<div class="card"><header><div><h3>${esc(r.name)}</h3><p class="note">${list.length} item${list.length === 1 ? '' : 's'} in ${esc(lp())}${A.items.length ? ', ' + pct(list.length / A.items.length) + ' of your news' : ''}</p></div>${close}</header>${sp}
        ${list.length ? `<ul class="items">${list.slice(0, 60).map(itemLi).join('')}</ul>${list.length > 60 ? '<p class="note">Showing the newest 60.</p>' : ''}` : `<p class="empty">Nothing about ${esc(r.name)} in ${esc(lp())}. Try another month or All.</p>`}</div>`;
    }
  } else {
    const plays = S.plays.filter(p => p.loc.key === S.sel.key && inP(p.month));
    const L = (plays[0] || S.plays.find(p => p.loc.key === S.sel.key) || {}).loc;
    const tally = arr => { const t = {}; for (const p of arr) t[p.what] = (t[p.what] || 0) + p.min; return Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 5); };
    const shows = tally(plays.filter(p => p.isEp)), arts = tally(plays.filter(p => !p.isEp));
    const mins = plays.reduce((s, p) => s + p.min, 0);
    const row = ([n, m]) => `<li><span class="t">${esc(n)}</span><small>${Math.round(m)} min</small></li>`;
    d.innerHTML = `<div class="card"><header><div><h3>${esc(L ? L.city : S.sel.key)}</h3><p class="note">${(mins / 60).toFixed(1)} hours listened in ${esc(lp())}</p></div>${close}</header>
      ${spark(k => S.plays.filter(p => p.month === k && p.loc.key === S.sel.key).reduce((s, p) => s + p.min, 0), 'l')}
      ${plays.length ? `<h2 style="margin-top:14px">Music</h2><ul class="items">${arts.map(row).join('') || '<li class="empty">None</li>'}</ul><h2 style="margin-top:14px">Podcasts</h2><ul class="items">${shows.map(row).join('') || '<li class="empty">None</li>'}</ul>` : `<p class="empty">No listening here in ${esc(lp())}.</p>`}</div>`;
  }
  $('close').onclick = () => select(null);
}
function select(sel) {
  S.sel = sel;
  if (sel) {
    ctl.autoRotate = false;
    const p = sel.type === 'c' ? info(sel.key) : (S.plays.find(x => x.loc.key === sel.key) || {}).loc;
    if (p) G.pointOfView({ lat: p.lat, lng: p.lng, altitude: 1.9 }, reduce ? 0 : 900);
  }
  drawGlobe(); renderPanel();
  if (sel && innerWidth <= 900) $('detail').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}
function renderTicks() {
  const counts = S.months.map(k => ACT().filter(i => i.month === k).length), mx = Math.max(1, ...counts);
  const many = S.months.length > 13, step = S.months.length > 48 ? 12 : S.months.length > 30 ? 6 : 3;
  const labs = ['All'].concat(S.months.map(k => !many ? MON[+k.slice(5) - 1] : ((+k.slice(5) - 1) % step === 0 ? (step === 12 ? k.slice(0, 4) : mShort(k)) : '')));
  const t = $('ticks'); t.parentElement.style.setProperty('--n', labs.length);
  t.innerHTML = labs.map((l, i) => `<span data-i="${i}" class="${i === S.m ? 'on' : ''}"><b style="--h:${i ? Math.round(counts[i - 1] / mx * 22) : 0}px"></b>${l || '&nbsp;'}</span>`).join('');
  const r = $('month'); r.max = labs.length - 1; r.value = S.m; r.setAttribute('aria-valuetext', periodLabel());
}
function update() { A = agg(); renderTicks(); drawGlobe(); renderPanel(); }

// ---------- controls ----------
$('month').addEventListener('input', e => { S.m = +e.target.value; stop(); update(); });
$('ticks').addEventListener('click', e => { const s = e.target.closest('span'); if (s) { S.m = +s.dataset.i; stop(); update(); } });
$('rank').addEventListener('click', e => { const b = e.target.closest('button'); if (b) select({ type: 'c', key: b.dataset.c }); });
$('lrank').addEventListener('click', e => { const b = e.target.closest('button'); if (b) select({ type: 'l', key: b.dataset.l }); });
for (const [id, k] of [['lyAbout', 'about'], ['lyListen', 'listen']]) $(id).addEventListener('click', e => { S[k] = !S[k]; e.currentTarget.setAttribute('aria-pressed', S[k]); drawGlobe(); });
let timer = null;
function stop() { clearInterval(timer); timer = null; $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play months'); }
$('play').addEventListener('click', () => {
  if (timer) return stop();
  $('play').textContent = '❚❚'; $('play').setAttribute('aria-label', 'Pause');
  S.m = 1; update();
  timer = setInterval(() => { if (S.m >= S.months.length) return stop(); S.m++; update(); }, S.months.length > 24 ? 700 : 1500);
});
addEventListener('keydown', e => { if (e.key === 'Escape' && S.sel && !document.querySelector('dialog[open]')) select(null); });
function setMode(m, push, keep = true) {
  S.mode = m; S.sel = null; setMonths(keep);
  $('mNews').setAttribute('aria-selected', m === 'news'); $('mMusic').setAttribute('aria-selected', m === 'music');
  $('h1').textContent = m === 'music' ? 'Where my music comes from' : 'Where my news goes';
  $('lyAboutT').textContent = m === 'music' ? "Where it's from" : "What it's about";
  $('lyAbout').style.color = m === 'music' ? 'var(--music)' : 'var(--hot)';
  document.documentElement.style.setProperty('--acc', m === 'music' ? 'var(--music)' : 'var(--hot)');
  $('srcBtn').hidden = m === 'music';
  if (push !== false) { try { history.replaceState(null, '', '#' + m); } catch (e) {} }
  update();
}
$('mNews').addEventListener('click', () => setMode('news'));
$('mMusic').addEventListener('click', () => setMode('music'));

// ---------- news sources ----------
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
function renderSources() {
  const srcs = S.model.sources, ed = newsEdits(), m = S.matcher;
  const on = srcs.filter(s => m.isNews(s.name)), off = srcs.filter(s => !m.isNews(s.name)).slice(0, 60);
  // channels the person added by hand but hasn't watched still show, so they can be removed
  for (const n of ed.add) if (!srcs.some(s => MGGeo.norm(s.name) === MGGeo.norm(n))) on.push({ name: n, n: 0 });
  const li = (s, checked) => `<li><input type="checkbox" ${checked ? 'checked' : ''} data-n="${esc(s.name)}" id="s_${esc(MGGeo.norm(s.name))}_${checked ? 1 : 0}"><span><label for="s_${esc(MGGeo.norm(s.name))}_${checked ? 1 : 0}" style="margin:0;font-weight:600;font-size:15px;display:inline">${esc(s.name)}</label><small>${s.n.toLocaleString()} watched${checked ? ' · ' + esc(m.why(s.name)) : ''}</small></span></li>`;
  $('srcOn').innerHTML = on.map(s => li(s, true)).join('') || '<li class="empty">None yet. Tick channels on the right.</li>';
  $('srcOff').innerHTML = off.map(s => li(s, false)).join('') || '<li class="empty">Nothing else in your history.</li>';
  $('srcOnN').textContent = `(${on.length})`;
}
async function editSource(name, makeNews) {
  const ed = newsEdits(), k = MGGeo.norm(name);
  ed.add = ed.add.filter(n => MGGeo.norm(n) !== k); ed.remove = ed.remove.filter(n => MGGeo.norm(n) !== k);
  const builtIn = MGModel.newsMatcher(D.newsList, {}).isNews(name);
  if (makeNews && !builtIn) ed.add.push(name);
  if (!makeNews && builtIn) ed.remove.push(name);
  MGStore.setLocal('news-edits', ed);
  await rebuild(); setMonths(true); update(); renderSources();
}
$('srcBtn').addEventListener('click', () => { renderSources(); $('srcDlg').showModal(); });
$('srcDlg').addEventListener('change', e => { const c = e.target.closest('input[type=checkbox]'); if (c) editSource(c.dataset.n, c.checked); });
$('srcAdd').addEventListener('click', () => { const v = $('srcName').value.trim(); if (v) { $('srcName').value = ''; editSource(v, true); } });
$('srcName').addEventListener('keydown', e => { if (e.key === 'Enter') $('srcAdd').click(); });
$('srcReset').addEventListener('click', async () => { MGStore.setLocal('news-edits', { add: [], remove: [] }); await rebuild(); setMonths(true); update(); renderSources(); });

// ---------- monthly totals CSV ----------
$('csvBtn').addEventListener('click', () => {
  const rows = [['view', 'month', 'country_code', 'country', 'count', 'share_of_month']];
  for (const [view, items] of [['news', S.news], ['music', S.mitems]])
    for (const r of MGModel.monthly(items)) rows.push([view, r.month, r.a2, info(r.a2) ? info(r.a2).name : r.a2, r.n, r.share.toFixed(4)]);
  const csv = rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'media-globe-monthly.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- share card ----------
const C = { view: 'news', year: null };
function years() {
  const ys = new Set(S.news.concat(S.mitems).map(i => i.month.slice(0, 4)));
  return [...ys].sort();
}
function cardSection(mode, year) {
  const items = (mode === 'music' ? S.mitems : S.news).filter(i => i.month.startsWith(year));
  const by = {}; for (const i of items) for (const t of i.tags) by[t] = (by[t] || 0) + 1;
  return { mode, label: mode === 'music' ? 'Where my music comes from' : 'Where my news went', ranked: Object.entries(by).sort((a, b) => b[1] - a[1]), total: items.length, unitPlural: mode === 'music' ? 'songs played' : 'news videos and episodes' };
}
async function drawCard() {
  const secs = (C.view === 'both' ? ['news', 'music'] : [C.view]).map(m => cardSection(m, C.year));
  if (!D.geo) D.geo = await getJSON('data/world.geo.json');
  await MGCard.draw($('card'), { sections: secs, year: C.year, geo: D.geo, world: D.world, polyA2, siteName: SITE.name, siteUrl: SITE.url });
  for (const b of $('cardView').children) b.setAttribute('aria-pressed', b.dataset.v === C.view);
  for (const b of $('cardYear').children) b.setAttribute('aria-pressed', b.dataset.y === C.year);
}
$('shareBtn').addEventListener('click', () => {
  const ys = years();
  const selYear = S.m ? S.months[S.m - 1].slice(0, 4) : ys[ys.length - 1];
  C.year = ys.includes(selYear) ? selYear : ys[ys.length - 1];
  C.view = S.mode;
  const hasN = S.news.length > 0, hasM = S.mitems.length > 0;
  for (const b of $('cardView').children) b.disabled = (b.dataset.v === 'news' && !hasN) || (b.dataset.v === 'music' && !hasM) || (b.dataset.v === 'both' && !(hasN && hasM));
  $('cardYear').innerHTML = ys.slice(-6).map(y => `<button data-y="${y}">${y}</button>`).join('');
  $('cardMsg').textContent = '';
  $('cardShare').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] }));
  $('shareDlg').showModal(); drawCard();
});
$('cardView').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) { C.view = b.dataset.v; drawCard(); } });
$('cardYear').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { C.year = b.dataset.y; drawCard(); } });
const cardBlob = () => new Promise(ok => $('card').toBlob(ok, 'image/png'));
const cardName = () => `my-${C.year}-media-map.png`;
$('cardSave').addEventListener('click', async () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(await cardBlob()); a.download = cardName(); a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000); $('cardMsg').textContent = 'Saved ' + cardName();
});
$('cardShare').addEventListener('click', async () => {
  const file = new File([await cardBlob()], cardName(), { type: 'image/png' });
  try { await navigator.share({ files: [file], title: `My ${C.year} media map`, text: SITE.url ? `Make yours at ${SITE.url}` : '' }); }
  catch (e) { if (e.name !== 'AbortError') $('cardMsg').textContent = 'Sharing did not work here. Use Download instead.'; }
});
})();
