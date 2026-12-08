// Turns ingested events into what the globe shows: steps 2 to 4 of pipeline/run.py
// (filter news, tag countries, monthly totals) and the matching half of pipeline/music.py.
// Pure functions, so tools/check_public.mjs can run them in Node against the Python pipeline.
(function (root) {
  'use strict';
  const G = root.MGGeo || (typeof require !== 'undefined' ? require('./geo.js') : null);
  const norm = G.norm;

  // ---------- which sources count as news ----------
  // list: data/news_channels.json; edits: {add: [names], remove: [names]} kept in the person's browser.
  function newsMatcher(list, edits) {
    const known = new Set(list.channels.map(norm));
    const notNews = new Set((list.not_news || []).map(norm));
    const pats = (list.patterns || []).map(p => new RegExp(p, 'iu'));
    const add = new Set(((edits && edits.add) || []).map(norm));
    const remove = new Set(((edits && edits.remove) || []).map(norm));
    const cache = new Map();
    const why = name => {
      const k = norm(name);
      if (remove.has(k)) return '';
      if (add.has(k)) return 'you added it';
      if (notNews.has(k)) return '';
      if (known.has(k)) return 'built-in list';
      if (pats.some(p => p.test(name))) return 'name looks like news';
      return '';
    };
    const isNews = name => { let v = cache.get(name); if (v === undefined) { v = why(name); cache.set(name, v); } return !!v; };
    return { isNews, why };
  }

  // ---------- build ----------
  // res: output of MGIngest.ingest. opts: {isNews, origins: {key: A2}, world: {A2: {...}}}
  function build(res, opts) {
    const tagCache = new Map();
    const tag = t => { let v = tagCache.get(t); if (!v) { v = G.tag(t); tagCache.set(t, v); } return v; };
    const news = [], music = [], plays = [];
    const sources = new Map(); // name -> {n, news}
    const count = (name, isNews) => { const s = sources.get(name) || { name, n: 0, news: isNews }; s.n++; sources.set(name, s); };

    for (const e of res.yt) {
      if (e.m) {
        music.push({ time: e.t, month: e.t.slice(0, 7), artist: G.artistFromChannel(e.ch), title: e.ti, src: 'yt' });
        continue;
      }
      const isN = opts.isNews(e.ch);
      count(e.ch, isN);
      if (isN) news.push({ kind: 'video', title: e.ti, source: e.ch, time: e.t, month: e.t.slice(0, 7), url: e.id ? 'https://www.youtube.com/watch?v=' + e.id : '', tags: tag(e.ti) });
    }
    for (const p of res.sp) {
      if (p.ep) {
        const isN = opts.isNews(p.a);
        if (p.ms >= 60000) count(p.a, isN);
        if (isN && p.ms >= 60000) news.push({ kind: 'episode', title: p.ti, source: p.a, time: p.t, month: p.t.slice(0, 7), url: p.u ? 'https://open.spotify.com/episode/' + p.u : '', tags: tag(p.ti) });
      } else if (p.ms >= 30000) {
        music.push({ time: p.t, month: p.t.slice(0, 7), artist: p.a, title: p.ti, src: 'sp' });
      }
      const c = p.cc && opts.world[p.cc];
      if (c && p.ms >= 30000) plays.push({ month: p.t.slice(0, 7), loc: { key: p.cc, city: c.name, a2: p.cc, lat: c.lat, lng: c.lng, precise: false }, min: p.ms / 60000, isEp: !!p.ep, what: p.a, title: p.ti });
    }
    // Music: one origin lookup per artist; keep the most common spelling.
    const origins = opts.origins || {}, ignore = new Set(opts.ignore || []);
    const artistTally = new Map();
    const mitems = [];
    for (const m of music) {
      const k = norm(m.artist);
      if (!k || ignore.has(k)) continue;
      const a2 = origins[k] && opts.world[origins[k]] ? origins[k] : '';
      const t = artistTally.get(k) || { key: k, name: m.artist, n: 0, a2 }; t.n++; artistTally.set(k, t);
      mitems.push({ kind: 'play', time: m.time, month: m.month, title: m.title, source: m.artist, key: k, tags: a2 ? [a2] : [] });
    }
    const byTime = (a, b) => (b.time < a.time ? -1 : 1);
    news.sort(byTime); mitems.sort(byTime);
    return {
      news, music: mitems, plays,
      sources: [...sources.values()].sort((a, b) => b.n - a.n),
      unknownArtists: [...artistTally.values()].filter(a => !a.a2).sort((a, b) => b.n - a.n),
      artists: artistTally.size,
    };
  }

  // Monthly totals per country (pipeline/run.py's monthly_by_country.csv).
  function monthly(items) {
    const per = {}, by = {};
    for (const i of items) {
      per[i.month] = (per[i.month] || 0) + 1;
      for (const t of i.tags) { const k = i.month + '|' + t; by[k] = (by[k] || 0) + 1; }
    }
    return Object.entries(by).map(([k, n]) => { const [month, a2] = k.split('|'); return { month, a2, n, share: n / per[month] }; })
      .sort((a, b) => a.month < b.month ? -1 : a.month > b.month ? 1 : b.n - a.n);
  }

  root.MGModel = { newsMatcher, build, monthly };
  if (typeof module !== 'undefined') module.exports = root.MGModel;
})(typeof self !== 'undefined' ? self : globalThis);
