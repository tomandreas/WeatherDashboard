// /api/vessel-admin — management of vessel photos and the vessel list (used by admin.html)
// POST JSON { code, action, ... }   — every request needs the admin code
//   load                                   → { vessels, photos }  (fresh from GitHub)
//   setCredit   { mmsi, file, credit }
//   reorder     { mmsi, files: [...] }     (new order; first is shown first in ForeFlight)
//   deletePhoto { mmsi, file }             (permanent)
//   movePhoto   { mmsi, file, toMmsi }     (to another listed vessel; gets the next free number there)
//   editVessel  { mmsi | name, newName?, newMmsi? }   (MMSI change renames the photo files)
//   deleteVessel{ mmsi | name, withPhotos? }
//   pending                                → { items: [{ id, mmsi, name, credit, uploaded, forced, separate }] } (oldest first)
//   pendingImage{ id }                     → { image: base64 JPEG }
//   approve     { id, credit? }            → publishes it exactly as an upload did before v1.2, then removes it from the queue
//   reject      { id }                     → deletes it from the queue (permanent)
//   pushSubscribe   { subscription }       → this device gets "New photo waiting" pushes (via the taf-alerts Worker)
//   pushUnsubscribe { endpoint }
//   pushStatus      { endpoint }           → { subscribed }
//   pushTest        { endpoint }           → one test push to this device
//   (env ADMIN_PUSH_SECRET = the Worker's secret; ALERTS_WORKER_URL default https://taf-alerts.tom-ostrem-airlift-github.workers.dev)
//
// Vercel environment variables: ADMIN_CODE (required), GITHUB_TOKEN (same token as the upload; Contents R/W on both repos),
// PHOTOS_REPO (default tomandreas/ais-photos), PENDING_REPO (private, default tomandreas/ais-photos-pending)

const REPO = process.env.PHOTOS_REPO || 'tomandreas/ais-photos';
const BRANCH = 'main';
const GH = 'https://api.github.com/repos/' + REPO + '/contents/';
const VALID_MMSI = /^[2-7]\d{8}$/;
const SAFE_FILE = /^\d{9}-\d+\.jpg$/;
const norm = s => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

function gh(path, opts = {}) {
  return fetch(GH + encodeURIComponent(path) + (opts.method ? '' : '?ref=' + BRANCH), {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'WeatherDashboard-vessel-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}
async function getFile(path) {
  const r = await gh(path);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub read ' + path + ': HTTP ' + r.status);
  return r.json();   // { content (base64), sha, ... }
}
async function readJson(path, fallback) {
  const f = await getFile(path);
  return f ? { data: JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')), sha: f.sha } : { data: fallback, sha: null };
}
async function putFile(path, base64, message, sha) {
  return gh(path, { method: 'PUT', body: JSON.stringify({ message, content: base64, branch: BRANCH, ...(sha ? { sha } : {}) }) });
}
async function deleteFile(path, message) {
  const f = await getFile(path);
  if (!f) return;   // already gone
  const r = await gh(path, { method: 'DELETE', body: JSON.stringify({ message, sha: f.sha, branch: BRANCH }) });
  if (!r.ok) throw new Error('GitHub delete ' + path + ': HTTP ' + r.status);
}
async function updateJson(path, fallback, change, message) {
  for (let i = 0; i < 4; i++) {
    const { data, sha } = await readJson(path, fallback);
    const next = change(data);
    if (next === null) return data;
    const r = await putFile(path, Buffer.from(JSON.stringify(next, null, 2) + '\n', 'utf8').toString('base64'), message, sha);
    if (r.ok) return next;
    if (r.status !== 409 && r.status !== 422) throw new Error('GitHub write ' + path + ': HTTP ' + r.status);
  }
  throw new Error('Could not update ' + path + ' (busy), try again');
}
const fileNo = f => Number((String(f).match(/-(\d+)\.jpg$/) || [])[1] || 0);

// Copy a photo to <toMmsi>-<n>.jpg (next free number), returns the new file name
async function copyPhoto(file, toMmsi, photos, message) {
  const src = await getFile(file);
  if (!src) throw new Error(file + ' not found in the repo');
  let n = (photos[toMmsi] || []).reduce((m, p) => Math.max(m, fileNo(p.file)), 0) + 1;
  for (let i = 0; i < 10; i++, n++) {
    const name = toMmsi + '-' + n + '.jpg';
    const r = await putFile(name, src.content.replace(/\n/g, ''), message);
    if (r.ok) return name;
    if (r.status !== 422) throw new Error('GitHub write ' + name + ': HTTP ' + r.status);
  }
  throw new Error('No free file name for ' + toMmsi);
}

// ---------- photo approval queue (private repo, its default branch) ----------
const PENDING_REPO = process.env.PENDING_REPO || 'tomandreas/ais-photos-pending';
const SAFE_ID = /^\d{8}T\d{6}Z-\d{9}-[a-z0-9]{1,8}$/;
function ghp(path, opts = {}, raw) {
  return fetch('https://api.github.com/repos/' + PENDING_REPO + '/contents/' + path, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'WeatherDashboard-vessel-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}
const QUEUE_ERR = 'Approval queue not reachable (check that GITHUB_TOKEN can read and write ' + PENDING_REPO + ')';
async function pendingList() {
  const r = await ghp('pending');
  if (r.status === 404) {   // folder not created yet (no uploads) — or no access: tell them apart
    const repo = await fetch('https://api.github.com/repos/' + PENDING_REPO, { headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'WeatherDashboard-vessel-admin' } });
    if (!repo.ok) throw new Error(QUEUE_ERR);
    return [];
  }
  if (!r.ok) throw new Error(QUEUE_ERR + ' — HTTP ' + r.status);
  const dir = await r.json();
  const metas = (Array.isArray(dir) ? dir : []).filter(f => /\.json$/.test(f.name) && SAFE_ID.test(f.name.slice(0, -5)));
  const items = await Promise.all(metas.map(async f => {
    const m = await ghp('pending/' + f.name, {}, true);
    if (!m.ok) return null;
    try { return JSON.parse(await m.text()); } catch (e) { return null; }
  }));
  return items.filter(Boolean).sort((a, b) => String(a.id).localeCompare(String(b.id)));
}
async function pendingImage(id) {
  const r = await ghp('pending/' + id + '.jpg', {}, true);
  if (r.status === 404) throw new Error('This photo is no longer in the queue');
  if (!r.ok) throw new Error(QUEUE_ERR + ' — HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
async function pendingDelete(path, message) {
  const g = await ghp(path);
  if (g.status === 404) return;
  if (!g.ok) throw new Error(QUEUE_ERR + ' — HTTP ' + g.status);
  const { sha } = await g.json();
  const r = await ghp(path, { method: 'DELETE', body: JSON.stringify({ message, sha }) });
  if (!r.ok && r.status !== 404) throw new Error('Could not remove ' + path + ' from the queue: HTTP ' + r.status);
}
async function pendingMeta(id) {
  const r = await ghp('pending/' + id + '.json', {}, true);
  if (r.status === 404) throw new Error('This photo is no longer in the queue');
  if (!r.ok) throw new Error(QUEUE_ERR + ' — HTTP ' + r.status);
  return JSON.parse(await r.text());
}

// Publish a photo to the public repo: the same steps the upload API did before v1.2
async function publish(meta, img, credit) {
  const mmsi = String(meta.mmsi), name = norm(meta.name), listName = meta.listName ? norm(meta.listName) : null;
  if (!VALID_MMSI.test(mmsi)) throw new Error('Bad MMSI in the queued photo');
  const photos = (await readJson('photos.json', {})).data;
  let n = (photos[mmsi] || []).reduce((mx, p) => Math.max(mx, fileNo(p.file)), 0) + 1, file = null;
  for (let i = 0; i < 8; i++, n++) {
    const f = mmsi + '-' + n + '.jpg';
    const r = await putFile(f, img.toString('base64'), 'Add photo ' + f + ' (' + name + ') from ' + (meta.by || 'Dashboard') + ', approved');
    if (r.ok) { file = f; break; }
    if (r.status !== 422) throw new Error('GitHub write ' + f + ': HTTP ' + r.status); // 422 = file exists
  }
  if (!file) throw new Error('Could not find a free file name, try again');
  await updateJson('photos.json', {}, d => {
    const list = d[mmsi] || (d[mmsi] = []);
    if (!list.some(p => p.file === file)) list.push({ file, credit });
    return d;
  }, 'photos.json: add ' + file);
  await updateJson('vessels.json', [], d => {
    if (d.some(x => String(x.mmsi) === mmsi)) return null;
    const byN = d.find(x => !x.mmsi && (norm(x.name) === name || (listName && norm(x.name) === listName)));
    if (byN) { byN.mmsi = mmsi; byN.name = name; } else d.push({ name, mmsi });
    d.sort((a, c) => a.name.localeCompare(c.name));
    return d;
  }, 'vessels.json: ' + name + ' ' + mmsi);
  return file;
}

// ---------- admin push devices (stored by the taf-alerts Worker) ----------
async function worker(path, body) {
  const secret = String(process.env.ADMIN_PUSH_SECRET || '').trim();
  if (!secret) throw new Error('Notifications are not set up on the server (ADMIN_PUSH_SECRET missing)');
  const base = (process.env.ALERTS_WORKER_URL || 'https://taf-alerts.tom-ostrem-airlift-github.workers.dev').replace(/\/$/, '');
  let r;
  try {
    r = await fetch(base + path, { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': secret }, body: JSON.stringify(body) });
  } catch (e) { throw new Error('Notification service not reachable'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 403) throw new Error('Notification service refused the server (ADMIN_PUSH_SECRET differs from the Worker)');
  if (!r.ok) throw new Error('Notification service: ' + (j.error || 'HTTP ' + r.status));
  return j;
}

function findVessel(list, b) {
  if (b.mmsi) return list.find(v => String(v.mmsi) === String(b.mmsi));
  return list.find(v => !v.mmsi && norm(v.name) === norm(b.name));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.ADMIN_CODE || !process.env.GITHUB_TOKEN) return res.status(500).json({ error: 'Admin is not configured on the server' });
  let b;
  try { b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch (e) { return res.status(400).json({ error: 'Bad request' }); }
  if (String(b.code || '') !== process.env.ADMIN_CODE) return res.status(403).json({ error: 'Wrong admin code' });
  const mmsi = b.mmsi ? String(b.mmsi) : '';
  const file = b.file ? String(b.file) : '';
  if (file && !SAFE_FILE.test(file)) return res.status(400).json({ error: 'Bad file name' });

  try {
    switch (b.action) {
      case 'load': {
        const [v, p] = await Promise.all([readJson('vessels.json', []), readJson('photos.json', {})]);
        return res.status(200).json({ vessels: v.data, photos: p.data });
      }

      case 'setCredit': {
        const credit = String(b.credit || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        if (!credit) return res.status(400).json({ error: 'Credit cannot be empty' });
        await updateJson('photos.json', {}, d => {
          const p = (d[mmsi] || []).find(x => x.file === file);
          if (!p) throw new Error('Photo not found');
          if (p.credit === credit) return null;
          p.credit = credit; return d;
        }, 'photos.json: credit for ' + file);
        return res.status(200).json({ ok: true });
      }

      case 'reorder': {
        const files = Array.isArray(b.files) ? b.files.map(String) : [];
        await updateJson('photos.json', {}, d => {
          const list = d[mmsi] || [];
          if (files.length !== list.length || !files.every(f => list.some(p => p.file === f))) throw new Error('Photo list changed, reload and try again');
          d[mmsi] = files.map(f => list.find(p => p.file === f)); return d;
        }, 'photos.json: reorder ' + mmsi);
        return res.status(200).json({ ok: true });
      }

      case 'deletePhoto': {
        await updateJson('photos.json', {}, d => {
          const list = d[mmsi] || [];
          if (!list.some(p => p.file === file)) return null;
          d[mmsi] = list.filter(p => p.file !== file);
          if (!d[mmsi].length) delete d[mmsi];
          return d;
        }, 'photos.json: remove ' + file);
        await deleteFile(file, 'Delete photo ' + file + ' (admin)');
        return res.status(200).json({ ok: true });
      }

      case 'movePhoto': {
        const to = String(b.toMmsi || '');
        if (!VALID_MMSI.test(to)) return res.status(400).json({ error: 'Target MMSI must be 9 digits starting with 2–7' });
        if (to === mmsi) return res.status(400).json({ error: 'Photo is already on that vessel' });
        const vessels = (await readJson('vessels.json', [])).data;
        if (!vessels.some(v => String(v.mmsi) === to)) return res.status(400).json({ error: 'No vessel with MMSI ' + to + ' in the list' });
        const photos = (await readJson('photos.json', {})).data;
        const entry = (photos[mmsi] || []).find(p => p.file === file);
        if (!entry) return res.status(400).json({ error: 'Photo not found' });
        const newFile = await copyPhoto(file, to, photos, 'Move photo ' + file + ' to ' + to + ' (admin)');
        await updateJson('photos.json', {}, d => {
          d[mmsi] = (d[mmsi] || []).filter(p => p.file !== file); if (!d[mmsi].length) delete d[mmsi];
          (d[to] = d[to] || []).push({ ...entry, file: newFile }); return d;
        }, 'photos.json: move ' + file + ' → ' + newFile);
        await deleteFile(file, 'Remove ' + file + ' after move (admin)');
        return res.status(200).json({ ok: true, file: newFile });
      }

      case 'editVessel': {
        const newName = b.newName ? norm(b.newName).slice(0, 60) : null;
        const newMmsi = b.newMmsi ? String(b.newMmsi).trim() : null;
        if (newMmsi && !VALID_MMSI.test(newMmsi)) return res.status(400).json({ error: 'MMSI must be 9 digits starting with 2–7' });
        const vessels = (await readJson('vessels.json', [])).data;
        const v = findVessel(vessels, b);
        if (!v) return res.status(400).json({ error: 'Vessel not found' });
        const oldMmsi = v.mmsi ? String(v.mmsi) : null;
        const mmsiChange = newMmsi && newMmsi !== oldMmsi;
        if (mmsiChange && vessels.some(x => String(x.mmsi) === newMmsi)) return res.status(400).json({ error: 'MMSI ' + newMmsi + ' is already used by another vessel' });

        // An MMSI change renames the photo files: copy to the new MMSI, update photos.json, then remove the old files
        let moved = [];
        if (mmsiChange && oldMmsi) {
          const photos = (await readJson('photos.json', {})).data;
          for (const p of photos[oldMmsi] || []) moved.push({ ...p, file: await copyPhoto(p.file, newMmsi, { [newMmsi]: moved }, 'Rename ' + p.file + ' for MMSI change (admin)'), old: p.file });
          if (moved.length) await updateJson('photos.json', {}, d => {
            delete d[oldMmsi];
            d[newMmsi] = moved.map(({ old, ...p }) => p); return d;
          }, 'photos.json: MMSI ' + oldMmsi + ' → ' + newMmsi);
        }
        await updateJson('vessels.json', [], d => {
          const x = findVessel(d, b);
          if (!x) throw new Error('Vessel not found');
          if (newName) x.name = newName;
          if (newMmsi) x.mmsi = newMmsi;
          d.sort((a, c) => a.name.localeCompare(c.name)); return d;
        }, 'vessels.json: edit ' + (oldMmsi || v.name));
        for (const m of moved) await deleteFile(m.old, 'Remove ' + m.old + ' after MMSI change (admin)');
        return res.status(200).json({ ok: true, renamed: moved.map(m => m.file) });
      }

      case 'deleteVessel': {
        const vessels = (await readJson('vessels.json', [])).data;
        const v = findVessel(vessels, b);
        if (!v) return res.status(400).json({ error: 'Vessel not found' });
        const m = v.mmsi ? String(v.mmsi) : null;
        const photos = (await readJson('photos.json', {})).data;
        const list = m ? photos[m] || [] : [];
        if (list.length && !b.withPhotos) return res.status(409).json({ error: 'This vessel has ' + list.length + ' photo(s). Confirm to delete them too.', code: 'has_photos', count: list.length });
        if (list.length) {
          await updateJson('photos.json', {}, d => { delete d[m]; return d; }, 'photos.json: remove all photos of ' + m);
          for (const p of list) await deleteFile(p.file, 'Delete ' + p.file + ' with vessel (admin)');
        }
        await updateJson('vessels.json', [], d => d.filter(x => x !== findVessel(d, b)), 'vessels.json: delete ' + (m || v.name));
        return res.status(200).json({ ok: true });
      }

      case 'pending':
        return res.status(200).json({ items: await pendingList() });

      case 'pendingImage':
      case 'approve':
      case 'reject': {
        const id = String(b.id || '');
        if (!SAFE_ID.test(id)) return res.status(400).json({ error: 'Bad id' });
        if (b.action === 'pendingImage') return res.status(200).json({ image: (await pendingImage(id)).toString('base64') });
        if (b.action === 'reject') {
          await pendingDelete('pending/' + id + '.json', 'Rejected ' + id);
          await pendingDelete('pending/' + id + '.jpg', 'Rejected ' + id + ' (image)');
          return res.status(200).json({ ok: true });
        }
        const meta = await pendingMeta(id), img = await pendingImage(id);
        const credit = String(b.credit || meta.credit || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        if (!credit) return res.status(400).json({ error: 'Credit cannot be empty' });
        const file = await publish(meta, img, credit);
        await pendingDelete('pending/' + id + '.json', 'Approved ' + id + ' → ' + file);
        await pendingDelete('pending/' + id + '.jpg', 'Approved ' + id + ' → ' + file + ' (image)');
        return res.status(200).json({ ok: true, file, mmsi: String(meta.mmsi) });
      }

      case 'pushSubscribe':
        return res.status(200).json(await worker('/admin/subscribe', { subscription: b.subscription }));
      case 'pushUnsubscribe':
        return res.status(200).json(await worker('/admin/unsubscribe', { endpoint: String(b.endpoint || '') }));
      case 'pushStatus':
        return res.status(200).json(await worker('/admin/status', { endpoint: String(b.endpoint || '') }));
      case 'pushTest': {
        const j = await worker('/admin/notify', { endpoint: String(b.endpoint || ''), title: 'Test notification', body: 'Notifications for new photos work on this device.', url: '/admin.html#pending', tag: 'adm-test' });
        if (!j.sent) return res.status(400).json({ error: 'This device is not registered any more. Turn notifications off and on again.' });
        return res.status(200).json({ ok: true });
      }

      case 'verify':
        return res.status(200).json({ ok: true });

      default:
        return res.status(400).json({ error: 'Unknown action' });
    }
  } catch (e) {
    return res.status(400).json({ error: String(e.message || e) });
  }
}
