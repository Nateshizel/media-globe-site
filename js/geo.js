// Country tagger for news titles. Reads rules/countries.json, the same rules file the
// Python pipeline (pipeline/tagger.py) uses, so both tag a title the same way.
(function (root) {
  'use strict';
  const RULES = [], BY_A2 = {};
  function useRules(json) {
    RULES.length = 0;
    for (const c of json.countries) {
      const r = { a2: c.a2, name: c.name, poly: c.poly, lat: c.lat, lng: c.lng,
        re: new RegExp('(?:^|[^\\p{L}])(?:' + c.kw + ')', 'iu'),
        cased: c.cased ? new RegExp(c.cased, 'u') : null,
        strip: c.strip ? new RegExp(c.strip, 'igu') : null };
      RULES.push(r); BY_A2[c.a2] = r;
    }
  }
  // ISO alpha-2 codes of the countries a title is about, in rule order.
  function tag(text) {
    if (!text) return [];
    const out = [];
    for (const r of RULES) {
      const t = r.strip ? text.replace(r.strip, '') : text;
      if (r.re.test(t) || (r.cased && r.cased.test(t))) out.push(r.a2);
    }
    return out;
  }
  // Artist / channel key: lowercased, letters and digits only ($ counts as s). Same as pipeline/music.py.
  const norm = s => String(s || '').toLowerCase().replace(/\$/g, 's').replace(/ÿ/g, 'y').replace(/[^\p{L}\p{N}]/gu, '');
  const artistFromChannel = ch => String(ch).replace(/\s*-\s*Topic$|VEVO$/, '').trim();
  root.MGGeo = { RULES, BY_A2, useRules, tag, norm, artistFromChannel };
  if (typeof module !== 'undefined') module.exports = root.MGGeo;
})(typeof self !== 'undefined' ? self : globalThis);
