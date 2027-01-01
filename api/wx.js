// /api/wx — thin proxy for raw TAF/METAR text.
//   GET /api/wx?ids=ENZV,ENBR   → { fetchedAt, stations: { ENZV: {...} } }
//   GET /api/wx?list=NO         → { stations: [{ id, name, taf, lat, lon }], withPositions }  (Norwegian METAR/TAF stations; lat/lon are null if NOAA gives none)
// Decoding happens in the page, so every source goes through the same parser.

export const config = { maxDuration: 30 };

const AWC = 'https://aviationweather.gov/api/data';
const MET = 'https://api.met.no/weatherapi/tafmetar/1.0';
// MET Norway requires an identifying User-Agent with contact info.
// Set MET_USER_AGENT in Vercel → Settings → Environment Variables.
const UA = process.env.MET_USER_AGENT || 'TAF-Timeline/1.0 (contact: set MET_USER_AGENT)';

const NOAA_SHORT = 3000, NOAA_MAX = 15000;   // how long to wait for NOAA: when MET Norway has everything / when it has not
const names = new Map();                     // aerodrome names come from NOAA only: kept for answers where it is late
const cache = new Map(); // per-instance memory cache: key → { t, data }
function cached(key, maxAgeMs) {
  const c = cache.get(key);
  return c && Date.now() - c.t < maxAgeMs ? c.data : null;
}
function store(key, data) { cache.set(key, { t: Date.now(), data }); return data; }

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(NOAA_MAX) });
  if (r.status === 204) return [];
  if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
  const txt = await r.text();
  return txt.trim() ? JSON.parse(txt) : [];
}
async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
  return r.text();
}
// "ddhhmmZ" of a report as epoch ms: the nearest such time to `ref`.
function stampMs(raw, ref) {
  const m = /\b[A-Z][A-Z0-9]{3}\s+(\d{2})(\d{2})(\d{2})Z\b/.exec(raw || '');
  if (!m) return null;
  const dd = +m[1], r = new Date(ref);
  let best = null;
  for (let k = -1; k <= 1; k++) {
    const dim = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + k + 1, 0)).getUTCDate();
    if (dd > dim) continue;
    const t = Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + k, dd, +m[2], +m[3]);
    if (best === null || Math.abs(t - ref) < Math.abs(best - ref)) best = t;
  }
  return best;
}
// MET Norway returns every message of the day, for all aerodromes asked for, without the words TAF, AMD and COR.
// Keeps the newest per aerodrome (the last one sent when two have the same time) and the earlier versions with that same time.
function newestPerStation(txt, prefix, now) {
  const out = {};
  for (let m of txt.split('=')) {
    m = m.replace(/\s+/g, ' ').trim();
    if (!m || /\bNIL\b/.test(m)) continue;
    if (!m.startsWith(prefix)) m = prefix + ' ' + m;
    const t = stampMs(m, now), id = (/^(?:TAF|METAR|SPECI|AMD|COR|\s)*([A-Z][A-Z0-9]{3})\b/.exec(m) || [])[1];
    if (t == null || !id) continue;
    const o = out[id];
    if (!o || t > o.t) out[id] = { raw: m, t, older: [] };
    else if (t === o.t) { o.older.push(o.raw); o.raw = m; }
  }
  return out;
}
const body = raw => String(raw || '').replace(/=/g, ' ').replace(/^(?:\s*(?:TAF|METAR|SPECI|AMD|COR)\b)+/, '').replace(/\s+/g, ' ').trim();
// Use NOAA's report instead of MET Norway's? Only when it is later, or a correction with the same time that MET Norway does not have.
function noaaIsNewer(met, raw, t) {
  if (!raw) return false;
  if (!met) return true;
  if (t == null) return false;
  if (met.t !== t) return t > met.t;
  const b = body(raw);
  return /\bCOR\b/.test(raw) && ![met.raw, ...met.older].some(o => body(o) === b);
}
const cleanName = n => (n ? String(n).replace(/,\s*[A-Z0-9]{1,3},\s*[A-Z]{2}$/, '').replace(/,\s*[A-Z]{2}$/, '') : null);
const epoch = v => (v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) || null);

// End of a TAF's validity (epoch ms), read from its "ddhh/ddhh" period. Day and hour are resolved against `ref`.
function tafEnd(raw, ref) {
  const m = /\b(\d{2})(\d{2})\/(\d{2})(\d{2})\b/.exec(raw || '');
  if (!m) return null;
  const dd = +m[3], hh = +m[4], r = new Date(ref);
  let best = null;
  for (let k = -1; k <= 1; k++) {
    const dim = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + k + 1, 0)).getUTCDate();
    if (dd > dim) continue;
    const t = Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + k, dd, hh);   // hour 24 rolls over to the next day
    if (best === null || Math.abs(t - ref) < Math.abs(best - ref)) best = t;
  }
  return best;
}
const tafExpired = (raw, ref, now) => { const e = tafEnd(raw, ref || now); return e != null && e <= now; };

// `tafs` and `metars` are NOAA's rows; null = not answered in time or failed.
function fromNOAA(tafs, metars) {
  const out = {};
  for (const t of tafs || []) {
    const id = t.icaoId;
    if (!id || out[id]?.taf) continue;
    out[id] = out[id] || { source: 'NOAA' };
    out[id].taf = t.rawTAF || t.rawText || null;
    out[id].tafIssue = epoch(t.issueTime);
    out[id].name = out[id].name || cleanName(t.name);
  }
  for (const m of metars || []) {
    const id = m.icaoId;
    if (!id) continue;
    out[id] = out[id] || { source: 'NOAA' };
    if (out[id].metar) continue; // newest first
    out[id].metarSource = 'NOAA';
    out[id].metar = m.rawOb || m.rawText || null;
    out[id].metarTime = epoch(m.obsTime ?? m.reportTime);
    out[id].name = out[id].name || cleanName(m.name);
  }
  return out;
}

// All aerodromes in one request each for TAF and METAR. null = could not be read.
async function fromMET(ids, errors, now) {
  const q = ids.join(',');
  const miss = e => { errors.push(String(e.message || e)); return null; };
  const [taf, metar] = await Promise.all([
    getText(`${MET}/taf.txt?icao=${q}`).then(t => newestPerStation(t, 'TAF', now)).catch(miss),
    getText(`${MET}/metar.txt?icao=${q}`).then(t => newestPerStation(t, 'METAR', now)).catch(miss)
  ]);
  return { taf, metar };
}

const inTime = (p, ms) => { let t; return Promise.race([p, new Promise(r => { t = setTimeout(r, ms, null); })]).finally(() => clearTimeout(t)); };

async function stationList() {
  const hit = cached('list:NO2', 24 * 3600e3);
  if (hit) return hit;
  // lat 82 so that Svalbard (78 N) is included
  const rows = await getJSON(`${AWC}/stationinfo?bbox=55,-5,82,35&format=json`);
  const list = (Array.isArray(rows) ? rows : [])
    .filter(s => /^EN[A-Z]{2}$/.test(s.icaoId || ''))
    .map(s => {
      const types = [].concat(s.siteType || []).join(',');
      const num = v => (v === null || v === undefined || v === '' || !isFinite(+v) ? null : +v);
      // if NOAA gives no site type, assume the station has a TAF rather than hiding it
      return { id: s.icaoId, name: s.site || s.name || '', taf: types ? /TAF/.test(types) : true, lat: num(s.lat ?? s.latitude), lon: num(s.lon ?? s.longitude) };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!list.length) return null;                                   // never keep an empty answer
  return store('list:NO2', { stations: list, withPositions: list.filter(s => s.lat !== null && s.lon !== null).length });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    if (req.query.list) {
      const l = await stationList();
      if (!l) { res.setHeader('Cache-Control', 'no-store'); return res.status(502).json({ error: 'NOAA returned no stations' }); }
      res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=86400');
      return res.status(200).json(l);
    }
    const ids = String(req.query.ids || '')
      .toUpperCase().split(',').map(s => s.trim())
      .filter(s => /^[A-Z0-9]{4}$/.test(s));
    const uniq = [...new Set(ids)].sort().slice(0, 30);
    if (!uniq.length) return res.status(400).json({ error: 'Add ?ids=ICAO,ICAO' });

    const key = 'wx:' + uniq.join(',');
    const hit = cached(key, 60e3);
    if (hit) { res.setHeader('Cache-Control', 's-maxage=60'); return res.status(200).json(hit); }

    // MET Norway first, for every aerodrome (it also has those outside Norway). NOAA is asked at the same time and used when
    // it is newer or MET Norway has nothing: one source can miss an amendment (NOAA did, ENBR 2027-01-01).
    const errors = [], now = Date.now(), q = encodeURIComponent(uniq.join(','));
    const noaa = ['taf', 'metar'].map(k => getJSON(`${AWC}/${k}?ids=${q}&format=json`).catch(e => { errors.push('NOAA ' + k + ': ' + String(e.message || e)); return null; }));
    const met = await fromMET(uniq, errors, now);
    const full = met.taf && met.metar && uniq.every(id => met.taf[id] && met.metar[id]);
    const wait = full ? Math.max(0, NOAA_SHORT - (Date.now() - now)) : NOAA_MAX;
    const stations = fromNOAA(...await Promise.all(noaa.map(p => inTime(p, wait))));
    for (const id of uniq) {
      const s = stations[id] || {}, mt = met.taf && met.taf[id], mm = met.metar && met.metar[id];
      const metOut = mt && tafExpired(mt.raw, mt.t, now), noaaOut = s.taf && tafExpired(s.taf, s.tafIssue, now);
      const useNoaa = s.taf && (!mt || (metOut !== noaaOut ? metOut : noaaIsNewer(mt, s.taf, stampMs(s.taf, now) ?? s.tafIssue)));
      if (mt && !useNoaa) { s.taf = mt.raw; s.tafIssue = mt.t; s.source = 'MET Norway'; }
      else if (s.taf && !met.taf) s.source = 'NOAA only, MET Norway not reached';
      if (mm && !noaaIsNewer(mm, s.metar, s.metar ? stampMs(s.metar, now) ?? s.metarTime : null)) { s.metar = mm.raw; s.metarTime = mm.t; s.metarSource = 'MET Norway'; }
      if (s.name) names.set(id, s.name); else if (names.has(id)) s.name = names.get(id);
      if (s.taf || s.metar) stations[id] = s;
    }
    if (errors.length && !Object.keys(stations).length) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({ error: errors.join('; ') });
    }

    const data = { fetchedAt: Date.now(), stations, errors };
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=60');
    return res.status(200).json(store(key, data));
  } catch (e) {
    return res.status(502).json({ error: String(e.message || e) });
  }
}
