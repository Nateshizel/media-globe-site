// Media Globe ingest: reads the files people export from Google Takeout and Spotify,
// entirely on their own device. Runs in a Web Worker (worker.js) and in Node (tools/check_public.mjs).
// Port of pipeline/convert.py + the reading half of pipeline/music.py.
//
// Accepts, in any mix:
//   Google Takeout  .zip (one or several parts), watch-history.json, watch-history.html
//   Spotify         my_spotify_data.zip, Streaming_History_Audio_*.json (Extended history),
//                   StreamingHistory_music_*.json / StreamingHistory_podcast_*.json (Account data)
// Returns compact events; nothing here touches the network.
(function (root) {
  'use strict';

  // ---------- zip (reads only the entries we need, so multi-GB Takeout zips are fine) ----------
  const u16 = (d, o) => d.getUint16(o, true), u32 = (d, o) => d.getUint32(o, true);
  const u64 = (d, o) => u32(d, o) + u32(d, o + 4) * 2 ** 32;
  async function bytes(blob, a, b) { return new DataView(await blob.slice(a, b).arrayBuffer()); }

  async function zipEntries(blob) {
    const tailLen = Math.min(blob.size, 65557 + 20);
    const tail = await bytes(blob, blob.size - tailLen, blob.size);
    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip file');
    let count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOff = u32(tail, eocd + 16);
    if ((cdOff === 0xffffffff || count === 0xffff) && eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) {
      const z64 = u64(tail, eocd - 20 + 8);
      const rec = await bytes(blob, z64, z64 + 56);
      count = u64(rec, 32); cdSize = u64(rec, 40); cdOff = u64(rec, 48);
    }
    const cd = await bytes(blob, cdOff, cdOff + cdSize);
    const dec = new TextDecoder();
    const out = [];
    for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
      if (u32(cd, p) !== 0x02014b50) break;
      const method = u16(cd, p + 10), nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
      let csize = u32(cd, p + 20), usize = u32(cd, p + 24), local = u32(cd, p + 42);
      const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
      for (let e = p + 46 + nameLen; e < p + 46 + nameLen + extraLen;) { // zip64 sizes and offsets
        const id = u16(cd, e), len = u16(cd, e + 2);
        if (id === 1) {
          let q = e + 4;
          if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
          if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
          if (local === 0xffffffff) { local = u64(cd, q); }
        }
        e += 4 + len;
      }
      out.push({ name, method, csize, usize, local });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  }

  async function zipRead(blob, entry) {
    const h = await bytes(blob, entry.local, entry.local + 30);
    const start = entry.local + 30 + u16(h, 26) + u16(h, 28);
    const raw = blob.slice(start, start + entry.csize);
    if (entry.method === 0) return new Uint8Array(await raw.arrayBuffer());
    if (entry.method !== 8) throw new Error('unsupported compression in ' + entry.name);
    const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // ---------- what a file is ----------
  const base = n => n.split('/').pop();
  function kindOf(name) {
    const b = base(name).toLowerCase(), full = name.toLowerCase();
    if (/^watch-history\.(json|html)$/.test(b) || (/(youtube|history)/.test(full) && /^watch-history/.test(b))) return b.endsWith('.html') ? 'yt-html' : 'yt-json';
    if (/^streaming_history_audio_.*\.json$/.test(b)) return 'sp-ext';
    if (/^streaminghistory(_music|_podcast)?_?\d*\.json$/.test(b)) return 'sp-acct';
    if (b.endsWith('.zip')) return 'zip';
    return null;
  }

  // ---------- YouTube Takeout ----------
  // Takeout writes local times with a zone abbreviation, e.g. "Dec 8, 2026, 11:52:39 AM MST".
  const TZ = { MST: -7, MDT: -6, PST: -8, PDT: -7, CST: -6, CDT: -5, EST: -5, EDT: -4, AKST: -9, AKDT: -8, HST: -10,
    AST: -4, ADT: -3, NST: -3.5, NDT: -2.5, UTC: 0, GMT: 0, WET: 0, WEST: 1, BST: 1, IST: 5.5, CET: 1, CEST: 2, EET: 2, EEST: 3,
    MSK: 3, TRT: 3, GST: 4, PKT: 5, ICT: 7, WIB: 7, SGT: 8, HKT: 8, AWST: 8, PHT: 8, JST: 9, KST: 9, ACST: 9.5,
    AEST: 10, AEDT: 11, ACDT: 10.5, NZST: 12, NZDT: 13, SAST: 2, CAT: 2, EAT: 3, WAT: 1, BRT: -3, ART: -3 };
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const unescape = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
    ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
  const strip = s => s.replace(/<[^>]+>/g, '');
  const pad = n => String(n).padStart(2, '0');

  function parseWhen(s) {
    // "Dec 8, 2026, 11:52:39 AM MST" (spaces may be U+202F / U+00A0 in newer exports); also "8 Dec 2026, 11:52:39 GMT"
    s = s.replace(/[  ]/g, ' ').trim();
    let m = /^(\w{3,4})\w*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})(?: ?([AP]M))? ?([A-Z]{2,5}|GMT[+-]\d{1,2}(?::\d{2})?)?$/i.exec(s);
    let mon, day, yr, H, M, Sec, ap, tz;
    if (m) [, mon, day, yr, H, M, Sec, ap, tz] = m;
    else if ((m = /^(\d{1,2}) (\w{3,4})\w*\.? (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})(?: ?([AP]M))? ?([A-Z]{2,5}|GMT[+-]\d{1,2}(?::\d{2})?)?$/i.exec(s))) [, day, mon, yr, H, M, Sec, ap, tz] = m;
    else return null;
    const mi = MONTHS[mon.toLowerCase()];
    if (mi === undefined) return null;
    let h = +H % 12 + (ap && ap.toUpperCase() === 'PM' ? 12 : 0);
    if (!ap) h = +H;
    let off = 0;
    if (tz) { const g = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/i.exec(tz); off = g ? (g[1] === '-' ? -1 : 1) * (+g[2] + (+g[3] || 0) / 60) : (TZ[tz.toUpperCase()] || 0); }
    const t = Date.UTC(+yr, mi, +day, h, +M, +Sec) - off * 3600e3;
    const d = new Date(t);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.000Z`;
  }

  const CELL = /<p class="mdl-typography--title">([\s\S]*?)<br><\/p><\/div><div class="content-cell[^"]*body-1">([\s\S]*?)<\/div>/g;
  const LINK = /<a href="([^"]*)">([\s\S]*?)<\/a>/g;
  function parseTakeoutHTML(text) {
    const out = []; let skipped = 0, undated = 0;
    for (const [, header, body] of text.matchAll(CELL)) {
      const links = [...body.matchAll(LINK)];
      const parts = body.split('<br>');
      const when = parseWhen(unescape(strip(parts.length >= 2 ? parts[parts.length - 2] : '')));
      if (!links.length) { skipped++; continue; }
      if (!when) { undated++; continue; }
      const verb = strip(parts[0]).split(' ', 1)[0].trim();
      const rec = { header: unescape(header), title: verb + ' ' + unescape(links[0][2]), titleUrl: unescape(links[0][1]), time: when };
      if (links.length > 1) rec.subtitles = [{ name: unescape(links[1][2]) }];
      out.push(rec);
    }
    return { records: out, skipped, undated };
  }

  // Watched-verb prefixes in the languages Takeout uses most; anything else keeps its verb (harmless for tagging).
  const VERB = /^(Watched|Has visto|Viste|Vous avez regardé|Hai guardato|Assistiu a|Você assistiu a|Angesehen:?|Bekeken|Obejrzano:?|Просмотрено:?|Izlendi:?|Đã xem|Menonton|Watched:)\s+/;
  const ytId = u => { const m = /[?&]v=([\w-]{6,})/.exec(u || ''); return m ? m[1] : ''; };

  // Takeout records -> compact watch events. Keeps only real videos with a known channel.
  function fromTakeout(records, sink) {
    for (const r of records) {
      if (!r || !r.time || !r.title || !r.subtitles || !r.subtitles[0]) continue;
      if (r.details && r.details.some(d => /ads/i.test(d.name || ''))) continue; // ads
      const url = r.titleUrl || '';
      if (url && !/watch\?v=|youtu\.be\//.test(url)) continue; // posts, searches, surveys
      const title = String(r.title).replace(VERB, '');
      if (/^https?:\/\//.test(title)) continue; // removed video, title unknown
      const ch = String(r.subtitles[0].name || '');
      const music = r.header === 'YouTube Music' || / - Topic$/.test(ch) || /VEVO$/.test(ch);
      sink.yt.push({ t: String(r.time).slice(0, 19) + 'Z', ch, ti: title, id: ytId(url), m: music ? 1 : 0 });
    }
  }

  // ---------- Spotify ----------
  // Extended Streaming History rows and Account-data rows -> one shape.
  function fromSpotify(rows, sink) {
    for (const r of rows) {
      if (!r) continue;
      if (r.ts) { // Extended
        const ep = !!r.episode_name;
        if (!ep && !r.master_metadata_album_artist_name) continue;
        sink.sp.push({ t: String(r.ts).slice(0, 19) + 'Z', ms: +r.ms_played || 0, cc: r.conn_country || '',
          a: ep ? (r.episode_show_name || 'Podcast') : r.master_metadata_album_artist_name,
          ti: (ep ? r.episode_name : r.master_metadata_track_name) || '', ep: ep ? 1 : 0,
          u: ep && r.spotify_episode_uri ? String(r.spotify_episode_uri).split(':').pop() : '' });
      } else if (r.endTime) { // Account data: endTime "2026-01-01 12:34" in UTC
        const ep = !!(r.podcastName || r.episodeName);
        const a = ep ? r.podcastName : r.artistName;
        if (!a) continue;
        const end = Date.parse(String(r.endTime).replace(' ', 'T') + ':00Z');
        if (!isFinite(end)) continue;
        const ms = +r.msPlayed || 0;
        sink.sp.push({ t: new Date(end - ms).toISOString().slice(0, 19) + 'Z', ms, cc: '', a, ti: (ep ? r.episodeName : r.trackName) || '', ep: ep ? 1 : 0, u: '' });
      }
    }
    sink.spAcct = sink.spAcct || rows.some(r => r && r.endTime && !r.ts);
  }

  // ---------- run ----------
  function decode(u8) { return new TextDecoder('utf-8').decode(u8); }
  function parseJSON(text, name) {
    try { return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); }
    catch (e) { throw new Error(name + ' is not valid JSON'); }
  }

  async function handle(name, getText, sink, log) {
    const k = kindOf(name);
    if (k === 'yt-json') {
      const recs = parseJSON(await getText(), name);
      if (!Array.isArray(recs)) throw new Error(name + ' is not a Takeout history list');
      const before = sink.yt.length; fromTakeout(recs, sink);
      log(`${base(name)}: ${(sink.yt.length - before).toLocaleString()} videos`); sink.used.push(name);
    } else if (k === 'yt-html') {
      const res = parseTakeoutHTML(await getText());
      const before = sink.yt.length; fromTakeout(res.records, sink);
      sink.undated += res.undated;
      log(`${base(name)}: ${(sink.yt.length - before).toLocaleString()} videos` + (res.undated ? `, ${res.undated.toLocaleString()} with a date we could not read` : '')); sink.used.push(name);
    } else if (k === 'sp-ext' || k === 'sp-acct') {
      const rows = parseJSON(await getText(), name);
      if (!Array.isArray(rows)) throw new Error(name + ' is not a Spotify history list');
      const before = sink.sp.length; fromSpotify(rows, sink);
      log(`${base(name)}: ${(sink.sp.length - before).toLocaleString()} plays`); sink.used.push(name);
    }
  }

  // files: [{name, blob}] where blob is a Blob/File (or anything with size, slice(), text()).
  async function ingest(files, log = () => {}) {
    const sink = { yt: [], sp: [], used: [], undated: 0, spAcct: false, ignored: [] };
    for (const f of files) {
      const k = kindOf(f.name);
      if (k === 'zip') {
        log(`Opening ${base(f.name)}…`);
        const entries = await zipEntries(f.blob);
        let n = 0;
        // Spotify zips hold both Extended and Account data only if you asked for both; prefer Extended when present.
        const hasExt = entries.some(e => kindOf(e.name) === 'sp-ext');
        for (const e of entries) {
          const ek = kindOf(e.name);
          if (!ek || ek === 'zip' || (ek === 'sp-acct' && hasExt)) continue;
          if (ek === 'sp-acct' && /StreamingHistory_?(Video|_video)/i.test(e.name)) continue;
          await handle(e.name, async () => decode(await zipRead(f.blob, e)), sink, log); n++;
        }
        if (!n) sink.ignored.push(base(f.name));
      } else if (k) {
        await handle(f.name, () => f.blob.text(), sink, log);
      } else sink.ignored.push(base(f.name));
    }
    // Spotify Extended and Account data can overlap if both are loaded: keep one row per (time, artist, title).
    if (sink.sp.length) {
      const seen = new Set();
      sink.sp = sink.sp.filter(p => { const k = p.t.slice(0, 16) + p.a + p.ti; if (seen.has(k)) return false; seen.add(k); return true; });
    }
    sink.yt.sort((a, b) => a.t < b.t ? -1 : 1); sink.sp.sort((a, b) => a.t < b.t ? -1 : 1);
    return sink;
  }

  root.MGIngest = { ingest, zipEntries, zipRead, parseTakeoutHTML, parseWhen, fromTakeout, fromSpotify, kindOf };
  if (typeof module !== 'undefined') module.exports = root.MGIngest;
})(typeof self !== 'undefined' ? self : globalThis);
