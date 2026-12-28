// /api/brief — weather data for the Base brief at the top of the TAF page. No keys or secrets.
//   GET /api/brief?part=model&base=ENBR   MEPS, hourly: wind 10 m and 2000 ft, cloud base and visibility at the base; lowest freezing level and worst icing within 5 NM of the LOS route (ENTC: of the airport)
//   GET /api/brief?part=waves&base=ENBR   highest significant wave height within 15 NM of Holmengrå / Fruholmen (none for ENTC)
//   GET /api/brief?part=htiset&base=ENBR  which HTI chart set MET Norway has now ({ sig, upd }); small, so the page can ask every 5 min
//   GET /api/brief?part=hti&base=ENBR     helicopter-triggered lightning along the LOS route, read from MET Norway's charts (none for ENTC); &v=<sig> asks for one set and is cached for as long as that set is current
//   GET /api/brief?part=hours             aerodrome and Jet A-1 hours (NOTAM + AIP) of the bases and the Bergen alternates, with the health of each source
// All times are epoch ms (UTC). Each part is fetched and cached on its own, so one source that is down never blocks the others.
// An error is answered with 502 and never cached.
import { inflateSync } from 'node:zlib';

export const config = { maxDuration: 60 };
const UA = process.env.MET_USER_AGENT || 'WeatherDashboard-brief/1.0 (contact: set MET_USER_AGENT)';
const H = 3600e3, HOURS = 38;                       // hours of data from the current hour
const mem = new Map();
const inflight = new Map();

async function get(url, ms = 25000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) { const e = new Error(new URL(url).pathname.split('/').pop().slice(0, 60) + ': HTTP ' + r.status); e.status = r.status; throw e; }
  return r;
}
async function pool(items, n, f) {                  // at most n requests at a time
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k], k); } }));
  return out;
}

/* ---------- MEPS (thredds.met.no) ---------- */
// Grid points [y, x] nearest each base, and the longitude used to turn grid wind into true wind.
const GRID = { ENBR: [416, 209, 5.22], ENTC: [819, 485, 18.92], ENHF: [871, 552, 23.67] };
const LAST_LEAD = 61;                               // the ncml has 67 steps; later ones are not needed
const runName = t => new Date(t).toISOString().replace(/[-:]/g, '').slice(0, 11) + 'Z';
function dodsValues(s, v) {
  const m = s.split('\n' + v + '.' + v + '[')[1];
  if (!m) throw new Error('MEPS: ' + v + ' missing');
  return m.split('\n\n')[0].split('\n').slice(1).filter(Boolean).map(l => +l.split(', ').pop());
}
// Every grid point within 5 NM of the LOS route (ROUTE below, the same as for HTI), or of the airport where there is no route. The base's own point is always in.
const NEAR = 5, ENTC = [[69.6833, 18.9189]], LCC = { x0: -1060084, y0: -1332517.9, d: 2500 };       // MEPS: Lambert 63.3N 15E, R 6371 km
const cellsOf = {};
export function area(base) {
  if (cellsOf[base]) return cellsOf[base];
  const r = Math.PI / 180, p0 = 63.3 * r, n = Math.sin(p0), F = 6371e3 * Math.cos(p0) * Math.tan(Math.PI / 4 + p0 / 2) ** n / n, r0 = F / Math.tan(Math.PI / 4 + p0 / 2) ** n;
  const toGrid = (la, lo) => { const q = F / Math.tan(Math.PI / 4 + la * r / 2) ** n, t = n * (lo - 15) * r; return [(r0 - q * Math.cos(t) - LCC.y0) / LCC.d, (q * Math.sin(t) - LCC.x0) / LCC.d]; };
  const toGeo = (j, i) => { const x = LCC.x0 + i * LCC.d, y = r0 - (LCC.y0 + j * LCC.d), q = Math.hypot(x, y); return [(2 * Math.atan((F / q) ** (1 / n)) - Math.PI / 2) / r, 15 + Math.atan2(x, y) / n / r]; };
  const rt = ROUTE[base] ? ROUTE[base].wp.map(w => [w[1], w[2]]) : ENTC, g = rt.map(p => toGrid(...p));
  const lo = k => Math.floor(Math.min(...g.map(p => p[k])) - 4.5), hi = k => Math.ceil(Math.max(...g.map(p => p[k])) + 4.5), box = [lo(0), hi(0), lo(1), hi(1)], [bj, bi] = GRID[base], cells = [];
  for (let j = box[0]; j <= box[1]; j++) for (let i = box[2]; i <= box[3]; i++) {
    const p = toGeo(j, i), k = 60 * Math.cos(p[0] * r), q = rt.map(w => [(w[1] - p[1]) * k, (w[0] - p[0]) * 60]); let d = Math.hypot(...q[0]);
    for (let m = 1; m < q.length; m++) { const [a, b] = [q[m - 1], q[m]], ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, -(a[0] * ux + a[1] * uy) / (ux * ux + uy * uy))); d = Math.min(d, Math.hypot(a[0] + t * ux, a[1] + t * uy)); }
    if (d <= NEAR || (j === bj && i === bi)) cells.push([j - box[0], i - box[2]]);
  }
  return (cellsOf[base] = { box, cells, at: [bj - box[0], bi - box[2]], nj: box[1] - box[0] + 1, ni: box[3] - box[2] + 1 });
}
function dodsRows(s, v, rows, ni) {                   // one row per line: "[t][level][y], x0, x1, ..."
  const m = s.split('\n' + v + '.' + v + '[')[1];
  if (!m) throw new Error('MEPS: ' + v + ' missing');
  const out = m.split('\n\n')[0].split('\n').slice(1).filter(Boolean).map(l => l.slice(l.indexOf(',') + 1).split(',').map(Number));
  if (out.length !== rows || out.some(q => q.length !== ni || q.some(x => !Number.isFinite(x) || Math.abs(x) > 1e6))) throw new Error('MEPS: incomplete ' + v);
  return out;
}
// Highest 0 °C crossing in feet from four levels sorted by height; 0 = at or below the lowest level, -1 = above the highest
const zeroC = lv => { for (let m = 2; m >= 0; m--) if (lv[m].t > 0 && lv[m + 1].t <= 0) return Math.round((lv[m].h + (lv[m + 1].h - lv[m].h) * lv[m].t / (lv[m].t - lv[m + 1].t)) * 3.281 / 100) * 100; return lv[3].t > 0 ? -1 : 0; };
async function mepsRun(run, base, t0) {
  const [j, i, lon] = GRID[base], i0 = Math.round((t0 - run) / H), i1 = Math.min(LAST_LEAD, i0 + HOURS), n = i1 - i0 + 1;
  const ar = area(base), A = `[${ar.box[0]}:1:${ar.box[1]}][${ar.box[2]}:1:${ar.box[3]}]`;
  const P = `[${j}][${i}]`, t = `[${i0}:1:${i1}]`;
  const sfc = v => v + t + '[0]' + P, pl = v => v + t + '[9:1:12]' + P;
  // small requests, three at a time: the server reads the fields one after the other (one large request takes 25 s or more) and
  // refuses too many at once (429), so a refused request waits and is sent again
  const parts = await pool([['icing_index' + t + '[0:1:5]' + A], ['geopotential_pl' + t + '[9:1:12]' + A], ['air_temperature_pl' + t + '[9:1:12]' + A], ['cloud_base_altitude', 'visibility_in_air'].map(sfc), ['x_wind_10m', 'y_wind_10m', 'wind_speed_of_gust'].map(sfc),
    ['x_wind_pl'].map(pl), ['y_wind_pl'].map(pl)], 3, async q => {
    const url = `https://thredds.met.no/thredds/dodsC/mepslatest/meps_det_2_5km_${runName(run)}.ncml.ascii?` + q.join(',').replace(/\[/g, '%5B').replace(/\]/g, '%5D');
    for (let k = 0; ; k++) {
      try { return (await (await get(url, 20000)).text()).replace(/\r/g, ''); }
      catch (e) { if (e.status !== 429 || k >= 4) throw e; await new Promise(ok => setTimeout(ok, 700 * (k + 1) + Math.random() * 500)); }
    }
  });
  const s = '\n' + parts.join('\n\n');
  const g = v => dodsValues(s, v);
  const tm = (s.match(/\nicing_index\.time\[\d+\]\n([^\n]+)/) || [])[1];
  const times = tm ? tm.split(',').map(x => Math.round(+x / 3600) * H) : [];
  if (times.length !== n || times[0] !== t0) throw new Error('MEPS: unexpected times');
  // the area is only right while the grid lies where it did: check the coordinates that came with the answer
  const ax = c => ((s.match(new RegExp('\nicing_index\\.' + c + '\\[\\d+\\]\n([^\n]+)')) || [])[1] || '').split(',').map(Number);
  if (Math.abs(ax('y')[0] - (LCC.y0 + ar.box[0] * LCC.d)) > 5 || Math.abs(ax('x')[0] - (LCC.x0 + ar.box[2] * LCC.d)) > 5) throw new Error('MEPS: the grid has moved');
  const u = g('x_wind_pl'), v = g('y_wind_pl'), z = dodsRows(s, 'geopotential_pl', n * 4 * ar.nj, ar.ni), tt = dodsRows(s, 'air_temperature_pl', n * 4 * ar.nj, ar.ni), ic = dodsRows(s, 'icing_index', n * 6 * ar.nj, ar.ni);
  const levels = (k, c) => [0, 1, 2, 3].map(p => { const q = (k * 4 + p) * ar.nj + c[0]; return { h: z[q][c[1]] / 9.80665, t: tt[q][c[1]] - 273.15, p }; }).sort((a, b) => a.h - b.h);
  const cb = g('cloud_base_altitude'), vi = g('visibility_in_air'), u0 = g('x_wind_10m'), v0 = g('y_wind_10m'), gu = g('wind_speed_of_gust');
  const rot = Math.sin(63.3 * Math.PI / 180) * (lon - 15);
  const wind = (a, b) => [Math.round((Math.atan2(-a, -b) * 180 / Math.PI + rot + 720) % 360), Math.round(Math.hypot(a, b) * 1.944)];
  const h = times.map((_, k) => {
    const lv = levels(k, ar.at).map(q => ({ ...q, u: u[k * 4 + q.p], v: v[k * 4 + q.p] }));
    let l = 0; while (l < 2 && lv[l + 1].h <= 609.6) l++;                          // 2000 ft = 609.6 m
    const a = lv[l], b = lv[l + 1], f = (609.6 - a.h) / (b.h - a.h);
    const all = ar.cells.map(c => zeroC(levels(k, c))).filter(x => x >= 0), fz = all.length ? Math.min(...all) : -1;          // lowest in the area
    const o = { s: wind(u0[k], v0[k]), g: Math.round(gu[k] * 1.944), w: wind(a.u + (b.u - a.u) * f, a.v + (b.v - a.v) * f), fz, top: Math.round(lv[3].h * 3.281),
      cb: cb[k] > 1e30 || !Number.isFinite(cb[k]) ? null : Math.round(cb[k] * 3.281 / 100) * 100, v: Math.round(vi[k]), ic: [0, 1, 2, 3, 4, 5].map(l => Math.max(...ar.cells.map(c => ic[(k * 6 + l) * ar.nj + c[0]][c[1]]))) };     // worst in the area at each height
    if (![...o.s, o.g, ...o.w, o.fz, o.top, o.v, ...o.ic].every(x => Number.isFinite(x) && Math.abs(x) < 1e6)) throw new Error('MEPS: incomplete run');
    return o;
  });
  return { run, t0, near: { nm: NEAR, points: ar.cells.length }, h };
}
async function model(base, now) {
  const t0 = Math.floor(now / H) * H;
  // a run is out roughly 1.5 to 2.5 h after its time; ask for the newest that can exist and go back when it is not there or not complete
  let err; const end = now + 32e3, newest = Math.floor((now - H) / (3 * H)) * 3 * H;
  for (let k = 0; k < 4 && (k === 0 || Date.now() < end); k++) { try { return await mepsRun(newest - k * 3 * H, base, t0); } catch (e) { err = e; if (e.status === 429) break; } }     // refused: an older run would be refused too
  throw err;
}

/* ---------- waves (api.met.no oceanforecast) ---------- */
const SEA = { ENBR: [60.85, 4.4316], ENHF: [71.092, 23.45] };
async function waves(base) {
  const [la, lo] = SEA[base], pts = [[la, lo]];
  for (const [r, k] of [[7, 6], [14, 10]]) for (let i = 0; i < k; i++) { const b = 2 * Math.PI * i / k; pts.push([la + r / 60 * Math.cos(b), lo + r / 60 * Math.sin(b) / Math.cos(la * Math.PI / 180)]); }
  const rs = (await pool(pts, 6, p => get(`https://api.met.no/weatherapi/oceanforecast/2.0/complete?lat=${p[0].toFixed(3)}&lon=${p[1].toFixed(3)}`, 15000).then(r => r.json()).then(j => j.properties).catch(() => null))).filter(p => p && p.timeseries && p.timeseries.length);
  if (rs.length < 9) throw new Error('Waves: only ' + rs.length + ' of ' + pts.length + ' points answered');
  const by = new Map();
  for (const p of rs) for (const t of p.timeseries) {
    const d = t.data.instant.details, h = d.sea_surface_wave_height, k = Date.parse(t.time);
    if (Number.isFinite(h) && (!by.has(k) || h > by.get(k)[1])) by.set(k, [k, h, Math.round(d.sea_surface_wave_from_direction)]);
  }
  const h = [...by.values()].sort((a, b) => a[0] - b[0]).slice(0, HOURS + 3);
  if (!h.length) throw new Error('Waves: no data');
  return { upd: Date.parse(rs[0].meta.updated_at) || null, points: rs.length, h };
}

/* ---------- HTI charts (api.met.no offshoremaps) ---------- */
// Chart position from latitude/longitude (polar stereographic; fitted on the airport and platform markers, about 1 NM):
const FIT = { western_norway: [1.70186, -0.00167, -35.81465, -5403.39234], northern_norway: [1.70304, 0.00097, -891.26745, -2769.75388] };
const chartXY = (area, la, lo) => {
  const [a, b, c, d] = FIT[area], r = 12742 * Math.tan((45 - la / 2) * Math.PI / 180), x = r * Math.sin(lo * Math.PI / 180), y = -r * Math.cos(lo * Math.PI / 180);
  return [a * x + b * y + c, b * x - a * y + d];
};
// Black square markers on the charts: every chart must have them where the formula says, otherwise the layout has changed and nothing is read.
const MARKS = {
  western_norway: [[60.2934, 5.2181], [59.3453, 5.2084], [58.8767, 5.6378], [58.0995, 6.6261], [58.2042, 8.0854], [61.176, 2.189], [60.6436, 3.7264], [58.367, 1.909]],
  northern_norway: [[70.6797, 23.6686], [70.4867, 22.1397], [69.6833, 18.9189], [70.8714, 29.0342], [70.6005, 29.6914], [71.0297, 27.8267], [70.0688, 24.9735], [69.9761, 23.3717], [69.0558, 18.5404]]
};
// LOS routes (vortex los-data.js; Tom approved 2026-12-26)
const ROUTE = {
  ENBR: { area: 'western_norway', wp: [['ENBR', 60.2934, 5.2181], ['01BILD', 60.35167, 5.1], ['01HJEL', 60.46667, 5.02583], ['01FEOS', 60.71583, 4.80267], ['01HOLW', 60.85, 4.43167]] },
  ENHF: { area: 'northern_norway', wp: [['ENHF', 70.6797, 23.6686], ['02MELK', 70.6625, 23.575], ['02VF02', 70.73333, 23.55], ['02VF01', 70.81667, 23.64167], ['02XLOS', 71.09167, 23.45]] }
};
const HTI_COL = [[255, 255, 0], [255, 165, 79], [255, 0, 0], [0, 255, 255], [0, 0, 255]];     // low, moderate, high, thunder risk, high thunder risk
const nm = (p, q) => Math.hypot((q[0] - p[0]) * 60, (q[1] - p[1]) * 60 * Math.cos((p[0] + q[0]) / 2 * Math.PI / 180));

export function decodePNG(buf) {                    // 8-bit RGB/RGBA, not interlaced: what MET Norway serves
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let p = 8, w = 0, h = 0, ch = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !ch || d[12]) throw new Error('unsupported PNG'); if (w > 3000 || h > 3000) throw new Error('PNG too large'); }
    else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), st = w * ch, out = Buffer.alloc(st * h);
  if (raw.length < (st + 1) * h) throw new Error('PNG cut short');
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], s = y * (st + 1) + 1, o = y * st, up = o - st;
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? out[o + x - ch] : 0, b = y ? out[up + x] : 0; let v = raw[s + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const c = x >= ch && y ? out[up + x - ch] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + x] = v;
    }
  }
  return { w, h, ch, px: out };
}
export function marksOK(img, area) {
  let ok = 0;
  for (const [la, lo] of MARKS[area]) {
    const [X, Y] = chartXY(area, la, lo).map(Math.round); let dark = 0;
    for (let y = Y - 2; y <= Y + 2; y++) for (let x = X - 2; x <= X + 2; x++) { const o = (y * img.w + x) * img.ch; if (img.px[o] < 60 && img.px[o + 1] < 60 && img.px[o + 2] < 60) dark++; }
    if (dark >= 18) ok++;
  }
  return ok >= MARKS[area].length - 1;
}
export function routeCells(base) {                  // 2.5 NM cells along the route, each with everything within 5 NM of it
  const { area, wp } = ROUTE[base], cum = [0];
  for (let i = 1; i < wp.length; i++) cum.push(cum[i - 1] + nm(wp[i - 1].slice(1), wp[i].slice(1)));
  const len = cum[cum.length - 1], n = Math.round(len / 2.5), at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const f = (d - cum[i - 1]) / (cum[i] - cum[i - 1]); return [wp[i - 1][1] + (wp[i][1] - wp[i - 1][1]) * f, wp[i - 1][2] + (wp[i][2] - wp[i - 1][2]) * f]; };
  // The scale of a polar stereographic map grows away from the pole: 2 / (1 + sin latitude). Without it 5 NM on the chart is only about 4.7 NM at Bergen.
  const pxNM = la => 1.852 * Math.hypot(FIT[area][0], FIT[area][1]) * 2 / (1 + Math.sin(la * Math.PI / 180));
  const pts = Array.from({ length: n * 4 + 1 }, (_, k) => { const q = at(len * k / (n * 4)); return [...chartXY(area, ...q), 5 * pxNM(q[0])]; });         // x, y and the 5 NM radius in pixels
  return { area, len, wp: wp.map((w, i) => [w[0], Math.round(cum[i] * 10) / 10]), cells: Array.from({ length: n }, (_, c) => pts.slice(c * 4, c * 4 + 5)) };
}
export function readRoute(img, rt) {
  return rt.cells.map(ps => {
    let g = 0, t = 0; const rad = Math.max(...ps.map(p => p[2])), xs = ps.map(p => p[0]), ys = ps.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys) - rad); y <= Math.max(...ys) + rad; y++) for (let x = Math.floor(Math.min(...xs) - rad); x <= Math.max(...xs) + rad; x++) {
      if (!ps.some(p => (x - p[0]) ** 2 + (y - p[1]) ** 2 <= p[2] * p[2])) continue;
      const o = (y * img.w + x) * img.ch, R = img.px[o], G = img.px[o + 1], B = img.px[o + 2];
      const k = HTI_COL.findIndex(c => Math.abs(R - c[0]) <= 24 && Math.abs(G - c[1]) <= 24 && Math.abs(B - c[2]) <= 24);
      if (k >= 3) t = Math.max(t, k - 2); else if (k >= 0) g = Math.max(g, k + 1);
    }
    return [g, t];
  });
}
// The list of charts is asked for at most once a minute. A chart is downloaded once per issue (its "updated" time), and once more
// when the issue is 30 min old, in case MET Norway still served the old picture just after the list changed.
const SETTLE = 30 * 60e3, CHART = 'https://api.met.no/weatherapi/offshoremaps/1.0/';
const charts = new Map();
let avail = null;
async function htiList(now) {
  if (!avail || now - avail.t > 60e3) {
    const a = { t: now, p: get(CHART + 'available.json?type=helicoptertriggeredlightningindex', 12000).then(r => r.json()) };
    avail = a; a.p.catch(() => { if (avail === a) avail = null; });
  }
  return { at: avail.t, all: await avail.p };
}
export function htiSetOf(all, area, now) {          // the charts to read, the newest "updated" and a signature that changes only when MET Norway issues something new
  const L = all.filter(c => c.params && c.params.area === area).map(c => ({ t: Date.parse(c.params.time), u: Date.parse(c.updated) || 0 })).filter(c => c.t).sort((a, b) => a.t - b.t);
  const t0 = Math.floor(now / H) * H, list = L.filter(c => c.t >= t0 && c.t <= t0 + HOURS * H), upd = Math.max(0, ...L.map(c => c.u));
  if (!list.length) throw new Error('HTI: no charts');
  let k = 2166136261; for (const ch of L.filter(c => c.t >= upd).map(c => c.t + '@' + c.u).join()) k = Math.imul(k ^ ch.charCodeAt(0), 16777619) >>> 0;      // hours that run out do not change it
  return { list, upd: upd || null, sig: upd.toString(36) + '-' + k.toString(36) };
}
async function htiset(base, now) {
  const { at, all } = await htiList(now), { upd, sig } = htiSetOf(all, ROUTE[base].area, now);
  return { sig, upd, checked: at };
}
async function hti(base, now) {
  const rt = routeCells(base), { at, all } = await htiList(now), { list, upd, sig } = htiSetOf(all, rt.area, now), use = new Set();
  const h = await pool(list, 5, async c => {
    const key = [base, c.t, c.u].join(), old = charts.get(key); use.add(key);
    if (old && (old.t >= c.u + SETTLE || now - old.t < 300e3)) return [c.t, old.v, null, old.t >= c.u + SETTLE];
    try {
      const iso = new Date(c.t).toISOString().replace('.000', '');
      const img = decodePNG(Buffer.from(await (await get(`${CHART}helicoptertriggeredlightningindex?area=${rt.area}&time=${encodeURIComponent(iso)}`, 15000)).arrayBuffer()));
      if (img.w !== 1300 || img.h !== 1300 || !marksOK(img, rt.area)) return [c.t, null, 'layout'];
      const v = readRoute(img, rt); charts.set(key, { t: now, v });
      return [c.t, v, null, now >= c.u + SETTLE];
    } catch (e) { return [c.t, null, 'fetch']; }
  });
  for (const k of charts.keys()) if (k.startsWith(base) && !use.has(k)) charts.delete(k);
  if (h.some(x => x[2] === 'layout')) throw new Error('HTI: the chart layout has changed');   // never guess from a chart that does not fit
  if (!h.some(x => x[1])) throw new Error('HTI: no chart could be read');
  return { sig, upd, checked: at, area: rt.area, final: h.every(x => x[1] && x[3]), nm: Math.round(rt.len * 10) / 10, wp: rt.wp, h: h.map(x => x.slice(0, 2)) };
}

/* ---------- opening and fuel hours (NOTAM service of the calculator repo, or its AIP file; read only) ---------- */
const ADS = ['ENBR', 'ENTC', 'ENHF', 'ENSO', 'ENHD', 'ENZV', 'ENFL', 'ENAL', 'ENKB'];
const DAY = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], DN = DAY.join('|');
// "MON - FRI: 0500 - 1835 (0400 - 1735), SAT: CLOSED": UTC, winter first, summer time in brackets. Returns 7 lists (Mon..Sun) of [from, to] minutes, or null when it cannot be read.
export function parseHours(txt, summer) {
  txt = String(txt || '').toUpperCase().replace(/[–—]/g, '-');
  if (/^\s*H24/.test(txt)) return DAY.map(() => [[0, 1440]]);
  const out = DAY.map(() => []), seen = new Set(), re = new RegExp(`(${DN})(?:\\s*-\\s*(${DN}))?\\s*:\\s*(.*?)(?=(?:${DN})(?:\\s*-\\s*(?:${DN}))?\\s*:|$)`, 'g');
  for (const m of txt.matchAll(re)) {
    const a = DAY.indexOf(m[1]), b = DAY.indexOf(m[2] || m[1]);
    const list = [...m[3].matchAll(/(\d\d):?(\d\d)\s*-\s*(\d\d):?(\d\d)(?:\s*\(\s*(\d\d):?(\d\d)\s*-\s*(\d\d):?(\d\d)\s*\))?/g)].map(r => { const k = summer && r[5] ? 5 : 1, f = +r[k] * 60 + +r[k + 1], t = +r[k + 2] * 60 + +r[k + 3]; return [f, t <= f ? t + 1440 : t]; });
    if (!list.length && !/CLOSED|CLSD|NIL/.test(m[3])) return null;
    for (let d = a; ; d = (d + 1) % 7) { out[d] = list; seen.add(d); if (d === b) break; }
  }
  return seen.size === 7 ? out : null;
}
const isSummer = t => { const f = o => +new Intl.DateTimeFormat('en-GB', { timeZone: o, hour: '2-digit', hourCycle: 'h23' }).format(t); return (f('Europe/Oslo') - f('UTC') + 24) % 24 === 2; };
// Every service (ad, fuel) of every aerodrome comes out as { open, unk, days }: open periods and undecided periods in epoch ms, and the
// published details per UTC day. A day marked "verify", or without clear hours, is undecided: never open, never closed.
const M1 = 60e3, DAYMS = 864e5, KEEP = ['state', 'p', 'svc', 'src', 'ids', 'verify', 'limits', 'notes', 'rmk', 'holiday', 'outside', 'also', 'raw'];
const KNOWN = ['sched', 'h24', 'clsd', 'nil', 'or', 'ppr'], MAXAGE = 24 * H;
const join = l => l.sort((x, y) => x[0] - y[0]).reduce((o, x) => { const p = o[o.length - 1]; if (p && x[0] <= p[1]) p[1] = Math.max(p[1], x[1]); else o.push([...x]); return o; }, []);
const cut = (l, a, b) => l.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, a], [b, y]].filter(q => q[1] > q[0])));
export function service(days, k) {                    // days: { 'YYYY-MM-DD': { ad, fuel } }
  let open = [], unk = [], shut = []; const out = {};
  for (const [day, x] of Object.entries(days)) {
    const t0 = Date.parse(day + 'T00:00:00Z'), h = x[k], ms = p => [t0 + p[0] * M1, t0 + p[1] * M1];
    if (!h) { unk.push([t0, t0 + DAYMS]); continue; }
    out[day] = Object.fromEntries(KEEP.filter(q => h[q] != null).map(q => [q, h[q]]));
    if (!h.verify && KNOWN.includes(h.state)) open.push(...h.p.map(ms)); else unk.push([t0, t0 + DAYMS]);
    for (const l of h.limits || []) if (l.closed) shut.push(...l.w.map(ms));
  }
  open = join(open); for (const [a, b] of shut) open = cut(open, a, b);       // a closure also ends hours that run past midnight
  return { open, unk: join(unk), days: out };
}
export function fromWorker(d, now) {
  const from = new Date(now - DAYMS).toISOString().slice(0, 10), to = new Date(now + 3 * DAYMS).toISOString().slice(0, 10), ad = {}, notams = {};
  for (const id of ADS) {
    const a = d.aerodromes[id], days = Object.fromEntries(Object.entries((a && a.days) || {}).filter(([k]) => k >= from && k <= to));
    ad[id] = { cov: !!(a && a.cov), ad: service(days, 'ad'), fuel: service(days, 'fuel') };
    for (const x of Object.values(days)) for (const h of [x.ad, x.fuel]) if (h) for (const n of [...(h.ids || []), ...(h.limits || []).map(l => l.id), ...(h.also ? [h.also.id] : [])]) if (d.notams && d.notams[n]) notams[n] = d.notams[n];
  }
  return { ad, notams };
}
function fromAip(fields, now) {                         // AIP hours alone: never NOTAM coverage
  const ad = {}, d0 = Math.floor(now / DAYMS) * DAYMS;
  for (const id of ADS) {
    const f = (fields || {})[id] || {}, days = {};
    for (let k = -1; k <= 3; k++) {
      const t = d0 + k * DAYMS, one = (e, svc) => {
        const hr = String((e && e.hr) || ''), w = hr ? parseHours(hr, isSummer(t + 12 * H)) : null, p = w && w[(new Date(t).getUTCDay() + 6) % 7];
        const state = p ? (/^\s*H24/i.test(hr) ? 'h24' : p.length ? 'sched' : 'clsd') : !hr ? 'none' : /\bPPR\b|prior permission/i.test(hr) ? 'ppr' : /\bO\/R\b/i.test(hr) ? 'or' : /^\s*NIL\b/i.test(hr) ? 'nil' : 'text';
        return { state, p: p || [], svc, src: state === 'none' ? 'NONE' : 'AIP', ...(p || !hr ? {} : { raw: hr.slice(0, 200) }), ...(e && e.rmk ? { rmk: String(e.rmk).slice(0, 300) } : {}) };
      };
      days[new Date(t).toISOString().slice(0, 10)] = { ad: one(f.ats, 'ATS'), fuel: one(f.fuel, 'FUEL') };
    }
    ad[id] = { cov: false, ad: service(days, 'ad'), fuel: service(days, 'fuel') };
  }
  return { ad, notams: {} };
}
let lastSet = null;                                   // the last good answer, used while the Worker cannot be reached
async function hours(now) {
  let down = '';
  try {
    const d = await (await get('https://aw169-hours.tom-ostrem-airlift-github.workers.dev/hours', 8000)).json();
    if (d.v !== 1 || !d.aerodromes || !(d.fetched > 0)) throw new Error('The answer could not be read');
    lastSet = d;
  } catch (e) { down = String(e.message || e).replace(/https?:\S+/g, '').slice(0, 120); console.warn('aw169-hours: ' + down); }
  const d = lastSet, health = d && { run: d.lastRun, runOk: !!d.lastRunOk, runWhy: String(d.lastRunWhy || '').slice(0, 200), src: d.health || {} };
  if (d && now - d.fetched <= MAXAGE) return { src: 'NOTAM', down, health, issued: d.issued, got: d.fetched, revised: String((d.aip && d.aip.revised) || '').slice(0, 40), aipAt: Date.parse(d.aip && d.aip.fetched) || null, ...fromWorker(d, now) };
  const j = await (await get('https://raw.githubusercontent.com/tomandreas/Airlift-AW169Calculator/main/data/ops_hours.json', 10000)).json();
  return { src: 'AIP', down, health, issued: null, got: d ? d.fetched : null, revised: String(j.revised || '').slice(0, 40), aipAt: Date.parse(j.fetched) || null, ...fromAip(j.fields, now) };
}

/* ---------- handler ---------- */
const PARTS = { model: { ttl: 1200, swr: 7200, bases: GRID, f: model }, waves: { ttl: 1800, bases: SEA, f: waves }, hti: { ttl: 60, swr: 0, bases: ROUTE, f: hti }, htiset: { ttl: 60, swr: 0, bases: ROUTE, f: htiset }, hours: { ttl: 900, f: (b, now) => hours(now) } };
export default async function handler(req, res) {
  const part = String(req.query.part || ''), base = String(req.query.base || '').toUpperCase(), P = Object.hasOwn(PARTS, part) ? PARTS[part] : null;
  if (!P || (P.bases && !Object.hasOwn(P.bases, base))) { res.setHeader('Cache-Control', 'no-store'); return res.status(400).json({ error: 'Use ?part=model|waves|htiset|hti|hours and &base=ENBR|ENTC|ENHF' }); }
  const now = Date.now(), key = part + (P.bases ? ':' + base : ''), hour = Math.floor(now / H);
  try {
    let c = mem.get(key);
    if (!c || c.hour !== hour || now - c.t > (c.data.down ? 120 : P.ttl) * 1000) {
      if (!inflight.has(key)) inflight.set(key, P.f(base, now).then(data => { const v = { t: now, hour, data }; mem.set(key, v); return v; }).finally(() => inflight.delete(key)));
      c = await inflight.get(key);
    }
    // HTI is never served stale. One finished chart set (&v=<its signature>) cannot change any more, so that answer may be kept.
    const v = part === 'hti' ? req.query.v : null;
    if (P.swr === 0) res.setHeader('Cache-Control', v && v !== c.data.sig ? 'no-store' : `public, max-age=0, s-maxage=${v && c.data.final ? 3 * 3600 : P.ttl}`);
    else res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${c.data.down ? 120 : P.ttl}, stale-while-revalidate=${c.data.down ? 60 : P.swr || P.ttl}`);
    return res.status(200).json({ part, base: P.bases ? base : undefined, fetchedAt: c.t, ...c.data });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: String((e && e.message) || e).slice(0, 200) });
  }
}
