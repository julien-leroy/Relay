'use strict';
// Relay — serveur local d'échange entre appareils.
// Node >= 18. Dépendances : better-sqlite3, busboy, web-push.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const Busboy = require('busboy');
const webpush = require('web-push');

// ---------- Configuration ----------
const PORT = parseInt(process.env.RELAY_PORT || '8787', 10);
const HOST = process.env.RELAY_HOST || '127.0.0.1';
const DATA_DIR = path.resolve(process.env.RELAY_DATA_DIR || path.join(__dirname, 'data'));
const FILES_DIR = path.join(DATA_DIR, 'files');
const RETENTION_DAYS = parseFloat(process.env.RELAY_RETENTION_DAYS || '30');
const BIG_FILE_BYTES = parseFloat(process.env.RELAY_BIG_FILE_BYTES || String(1024 ** 3));
const VAPID_SUBJECT = process.env.RELAY_VAPID_SUBJECT || 'mailto:relay@example.com';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DAY = 24 * 3600 * 1000;

fs.mkdirSync(FILES_DIR, { recursive: true });

// ---------- Base de données ----------
const db = new Database(path.join(DATA_DIR, 'relay.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'laptop',
  color TEXT NOT NULL DEFAULT '#2DB29A',
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  target TEXT,
  type TEXT NOT NULL,
  text TEXT,
  file_name TEXT,
  file_size INTEGER,
  mime TEXT,
  file_path TEXT,
  file_deleted INTEGER NOT NULL DEFAULT 0,
  draft INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_target ON items(target);
CREATE INDEX IF NOT EXISTS items_sender ON items(sender_id);
CREATE TABLE IF NOT EXISTS receipts (
  item_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (item_id, device_id)
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  sub TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
const setSetting = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(k, v);

// ---------- Web Push (clés VAPID générées au premier lancement) ----------
let vapid = getSetting('vapid');
if (!vapid) {
  vapid = JSON.stringify(webpush.generateVAPIDKeys());
  setSetting('vapid', vapid);
}
vapid = JSON.parse(vapid);
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey);

// ---------- Utilitaires ----------
const newId = () => crypto.randomBytes(9).toString('base64url');
const now = () => Date.now();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};

function send(res, status, body, headers = {}) {
  const isObj = body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body);
  const data = isObj ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(data);
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function readJson(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function authDevice(req) {
  const token = parseCookies(req).relay_token || req.headers['x-relay-token'];
  if (!token) return null;
  const d = db.prepare('SELECT * FROM devices WHERE token = ?').get(token);
  if (d) db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now(), d.id);
  return d || null;
}

function tokenCookie(req, token) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `relay_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000${secure}`;
}

const isUrl = (t) => /^https?:\/\/\S+$/i.test(t.trim());
const COLORS = ['#2DB29A', '#EA7E2C', '#7C5CD6', '#3B82C4', '#D94F70', '#22394E'];
const KINDS = ['phone', 'laptop', 'desktop', 'server', 'tablet'];

function publicDevice(d) {
  return { id: d.id, name: d.name, kind: d.kind, color: d.color, online: clients.has(d.id), lastSeen: d.last_seen };
}

function publicItem(it, me) {
  const sender = db.prepare('SELECT id, name, color, kind FROM devices WHERE id = ?').get(it.sender_id);
  const target = it.target && it.target !== 'all' ? db.prepare('SELECT id, name, color, kind FROM devices WHERE id = ?').get(it.target) : null;
  const receipt = me ? db.prepare('SELECT at FROM receipts WHERE item_id = ? AND device_id = ?').get(it.id, me.id) : null;
  return {
    id: it.id, type: it.type, text: it.text, fileName: it.file_name, fileSize: it.file_size, mime: it.mime,
    fileDeleted: !!it.file_deleted, big: it.type === 'file' && it.file_size > BIG_FILE_BYTES,
    createdAt: it.created_at, expiresAt: it.expires_at, target: it.target,
    sender: sender || { id: it.sender_id, name: 'Appareil supprimé', color: '#8C9AA5', kind: 'laptop' },
    targetDevice: target, sentByMe: me ? it.sender_id === me.id : false,
    retrievedAt: receipt ? receipt.at : null
  };
}

// Appareils qui doivent recevoir un élément.
function recipientsOf(it) {
  if (it.target === 'all') return db.prepare('SELECT id FROM devices WHERE id != ?').all(it.sender_id).map((r) => r.id);
  return it.target ? [it.target] : [];
}

function removeFile(it) {
  if (it.file_path) fs.rm(path.join(FILES_DIR, it.file_path), { force: true }, () => {});
}

// Marque un élément comme récupéré par un appareil, et supprime les gros fichiers quand tout le monde l'a pris.
function markRetrieved(it, deviceId) {
  db.prepare('INSERT OR IGNORE INTO receipts (item_id, device_id, at) VALUES (?, ?, ?)').run(it.id, deviceId, now());
  if (it.type === 'file' && it.file_size > BIG_FILE_BYTES && !it.file_deleted) {
    const need = recipientsOf(it);
    const got = new Set(db.prepare('SELECT device_id FROM receipts WHERE item_id = ?').all(it.id).map((r) => r.device_id));
    if (need.every((id) => got.has(id))) {
      removeFile(it);
      db.prepare('UPDATE items SET file_deleted = 1 WHERE id = ?').run(it.id);
    }
  }
  notify([it.sender_id, deviceId], 'change');
}

// ---------- Temps réel (SSE) ----------
const clients = new Map(); // deviceId -> Set(res)

function notify(deviceIds, event = 'change', data = {}) {
  for (const id of new Set(deviceIds)) {
    const set = clients.get(id);
    if (!set) continue;
    for (const res of set) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

function broadcastDevices() {
  const ids = db.prepare('SELECT id FROM devices').all().map((r) => r.id);
  notify(ids, 'devices');
}

setInterval(() => { for (const set of clients.values()) for (const res of set) res.write(': ping\n\n'); }, 25000);

// ---------- Notifications push ----------
function preview(it) {
  if (it.type === 'file') return `${it.file_name} · ${humanSize(it.file_size)}`;
  const t = (it.text || '').replace(/\s+/g, ' ').trim();
  return t.length > 120 ? t.slice(0, 117) + '…' : t;
}

function humanSize(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' Go';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' Mo';
  if (n >= 1e3) return Math.round(n / 1e3) + ' Ko';
  return n + ' o';
}

async function pushNew(it) {
  const sender = db.prepare('SELECT name FROM devices WHERE id = ?').get(it.sender_id);
  const payload = JSON.stringify({ title: `Relay · de ${sender ? sender.name : '?'}`, body: preview(it), tag: it.id });
  for (const devId of recipientsOf(it)) {
    if (clients.has(devId)) continue; // appli ouverte : le temps réel suffit
    for (const row of db.prepare('SELECT * FROM push_subs WHERE device_id = ?').all(devId)) {
      try {
        await webpush.sendNotification(JSON.parse(row.sub), payload, { TTL: 3600 });
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(row.endpoint);
        else console.warn('[push]', e.statusCode || '', e.body || e.message);
      }
    }
  }
}

function publish(it) {
  notify([it.sender_id, ...recipientsOf(it)], 'change');
  pushNew(it).catch((e) => console.warn('[push]', e.message));
}

// ---------- Création d'éléments ----------
function createTextItem(me, target, text, draft = false) {
  const t = now();
  const it = {
    id: newId(), sender_id: me.id, target, type: isUrl(text) ? 'link' : 'text', text: isUrl(text) ? text.trim() : text,
    created_at: t, expires_at: t + RETENTION_DAYS * DAY, draft: draft ? 1 : 0
  };
  db.prepare(`INSERT INTO items (id, sender_id, target, type, text, created_at, expires_at, draft)
              VALUES (@id, @sender_id, @target, @type, @text, @created_at, @expires_at, @draft)`).run(it);
  return db.prepare('SELECT * FROM items WHERE id = ?').get(it.id);
}

function validTarget(me, target) {
  if (target === 'all') return true;
  return !!(target && target !== me.id && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(target));
}

// Reçoit un formulaire multipart (fichiers + texte) en streaming direct sur le disque.
function receiveMultipart(req) {
  return new Promise((resolve, reject) => {
    let bb;
    try { bb = Busboy({ headers: req.headers, defParamCharset: 'utf8' }); } catch (e) { return reject(e); }
    const fields = {}; const files = []; const writes = [];
    bb.on('field', (name, val) => { fields[name] = val; });
    bb.on('file', (name, stream, info) => {
      const id = newId();
      const rel = id;
      const dest = path.join(FILES_DIR, rel);
      let size = 0;
      const out = fs.createWriteStream(dest);
      stream.on('data', (c) => { size += c.length; });
      stream.pipe(out);
      writes.push(new Promise((ok, ko) => {
        out.on('finish', () => {
          if (!info.filename) { fs.rm(dest, { force: true }, () => {}); return ok(); }
          files.push({ id, rel, name: info.filename, mime: info.mimeType || 'application/octet-stream', size });
          ok();
        });
        out.on('error', ko);
      }));
    });
    bb.on('close', () => Promise.all(writes).then(() => resolve({ fields, files })).catch(reject));
    bb.on('error', reject);
    req.on('aborted', () => { files.forEach((f) => fs.rm(path.join(FILES_DIR, f.rel), { force: true }, () => {})); reject(new Error('aborted')); });
    req.pipe(bb);
  });
}

function insertFileItems(me, target, files, draft) {
  const t = now();
  return files.map((f) => {
    db.prepare(`INSERT INTO items (id, sender_id, target, type, file_name, file_size, mime, file_path, created_at, expires_at, draft)
                VALUES (?, ?, ?, 'file', ?, ?, ?, ?, ?, ?, ?)`)
      .run(f.id, me.id, target, f.name, f.size, f.mime, f.rel, t, t + RETENTION_DAYS * DAY, draft ? 1 : 0);
    return db.prepare('SELECT * FROM items WHERE id = ?').get(f.id);
  });
}

// ---------- Nettoyage (rétention) ----------
function cleanup() {
  const old = db.prepare('SELECT * FROM items WHERE expires_at < ?').all(now());
  // brouillons abandonnés depuis plus d'un jour
  const drafts = db.prepare('SELECT * FROM items WHERE draft = 1 AND created_at < ?').all(now() - DAY);
  const del = db.prepare('DELETE FROM items WHERE id = ?');
  const delR = db.prepare('DELETE FROM receipts WHERE item_id = ?');
  for (const it of [...old, ...drafts]) { removeFile(it); delR.run(it.id); del.run(it.id); }
  // fichiers orphelins
  const known = new Set(db.prepare('SELECT file_path FROM items WHERE file_path IS NOT NULL').all().map((r) => r.file_path));
  for (const f of fs.readdirSync(FILES_DIR)) {
    const p = path.join(FILES_DIR, f);
    if (!known.has(f) && now() - fs.statSync(p).mtimeMs > DAY) fs.rm(p, { force: true }, () => {});
  }
  if (old.length || drafts.length) console.log(`[nettoyage] ${old.length} expiré(s), ${drafts.length} brouillon(s) supprimé(s)`);
}
cleanup();
setInterval(cleanup, 3600 * 1000);

// ---------- Fichiers statiques ----------
function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Interdit');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // Appli monopage : renvoie index.html pour les chemins sans extension.
      if (!path.extname(rel)) return serveStatic(req, res, '/index.html');
      return send(res, 404, 'Introuvable');
    }
    const ext = path.extname(file);
    const noCache = ['.html', '.js', '.css', '.webmanifest'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=604800',
      ...(rel === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {})
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- Téléchargement d'un fichier ----------
function serveItemFile(req, res, it, me, { take, inline }) {
  if (it.type !== 'file' || it.file_deleted || !it.file_path) return send(res, 410, { error: 'Fichier supprimé' });
  const p = path.join(FILES_DIR, it.file_path);
  fs.stat(p, (err, st) => {
    if (err) return send(res, 410, { error: 'Fichier supprimé' });
    const encoded = encodeURIComponent(it.file_name).replace(/['()]/g, escape);
    const headers = {
      'Content-Type': it.mime || 'application/octet-stream',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    };
    // Plages d'octets (reprise de téléchargement, aperçus vidéo)
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range && !take) {
      const start = range[1] ? parseInt(range[1], 10) : 0;
      const end = range[2] ? Math.min(parseInt(range[2], 10), st.size - 1) : st.size - 1;
      if (start > end) return send(res, 416, 'Plage invalide', { 'Content-Range': `bytes */${st.size}` });
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(p, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
    const stream = fs.createReadStream(p);
    stream.pipe(res);
    if (take) {
      // Récupération comptée seulement quand le fichier a été entièrement envoyé.
      res.on('finish', () => {
        const fresh = db.prepare('SELECT * FROM items WHERE id = ?').get(it.id);
        if (fresh) markRetrieved(fresh, me.id);
      });
    }
  });
}

function canSee(it, me) {
  return it.sender_id === me.id || it.target === me.id || it.target === 'all';
}

// ---------- Routeur ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://relay.local');
  const p = url.pathname;
  const m = req.method;

  if (!p.startsWith('/api/')) return serveStatic(req, res, p);

  // Création d'un appareil (première ouverture)
  if (p === '/api/devices' && m === 'POST') {
    const body = await readJson(req);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) return send(res, 400, { error: 'Nom requis' });
    const d = {
      id: newId(), name, kind: KINDS.includes(body.kind) ? body.kind : 'laptop',
      color: COLORS.includes(body.color) ? body.color : COLORS[0],
      token: crypto.randomBytes(24).toString('base64url'), created_at: now(), last_seen: now()
    };
    db.prepare('INSERT INTO devices (id, name, kind, color, token, created_at, last_seen) VALUES (@id, @name, @kind, @color, @token, @created_at, @last_seen)').run(d);
    broadcastDevices();
    return send(res, 201, { device: publicDevice(d) }, { 'Set-Cookie': tokenCookie(req, d.token) });
  }

  if (p === '/api/config' && m === 'GET') {
    return send(res, 200, { colors: COLORS, kinds: KINDS, retentionDays: RETENTION_DAYS, bigFileBytes: BIG_FILE_BYTES, vapidPublicKey: vapid.publicKey });
  }

  const me = authDevice(req);
  if (!me) return send(res, 401, { error: 'Appareil inconnu' });

  if (p === '/api/me' && m === 'GET') return send(res, 200, { device: publicDevice(me) });

  if (p === '/api/me' && m === 'PATCH') {
    const body = await readJson(req);
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 40) : me.name;
    const color = COLORS.includes(body.color) ? body.color : me.color;
    const kind = KINDS.includes(body.kind) ? body.kind : me.kind;
    if (!name) return send(res, 400, { error: 'Nom requis' });
    db.prepare('UPDATE devices SET name = ?, color = ?, kind = ? WHERE id = ?').run(name, color, kind, me.id);
    broadcastDevices();
    return send(res, 200, { device: publicDevice({ ...me, name, color, kind }) });
  }

  if (p === '/api/me' && m === 'DELETE') {
    db.prepare('DELETE FROM push_subs WHERE device_id = ?').run(me.id);
    db.prepare('DELETE FROM devices WHERE id = ?').run(me.id);
    broadcastDevices();
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'relay_token=; Path=/; Max-Age=0' });
  }

  if (p === '/api/devices' && m === 'GET') {
    const list = db.prepare('SELECT * FROM devices ORDER BY created_at').all().map(publicDevice);
    return send(res, 200, { devices: list, me: me.id });
  }

  // Boîte : ce qui m'attend
  if (p === '/api/box' && m === 'GET') {
    const rows = db.prepare(`
      SELECT i.* FROM items i
      WHERE i.draft = 0 AND i.sender_id != @me AND (i.target = @me OR i.target = 'all')
        AND i.expires_at > @now AND i.file_deleted = 0
        AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.item_id = i.id AND r.device_id = @me)
      ORDER BY i.created_at DESC`).all({ me: me.id, now: now() });
    return send(res, 200, { items: rows.map((it) => publicItem(it, me)) });
  }

  // Archive : envoyés + reçus déjà récupérés, 30 jours
  if (p === '/api/archive' && m === 'GET') {
    const rows = db.prepare(`
      SELECT i.* FROM items i
      WHERE i.draft = 0 AND i.expires_at > @now AND (
        i.sender_id = @me OR
        ((i.target = @me OR i.target = 'all') AND EXISTS (SELECT 1 FROM receipts r WHERE r.item_id = i.id AND r.device_id = @me))
      )
      ORDER BY i.created_at DESC LIMIT 500`).all({ me: me.id, now: now() });
    return send(res, 200, { items: rows.map((it) => publicItem(it, me)) });
  }

  // Envoi
  if (p === '/api/items' && m === 'POST') {
    const ctype = req.headers['content-type'] || '';
    let target, text, files = [];
    if (ctype.startsWith('multipart/form-data')) {
      const r = await receiveMultipart(req);
      target = r.fields.target; text = r.fields.text; files = r.files;
    } else {
      const body = await readJson(req);
      target = body.target; text = body.text;
    }
    if (!validTarget(me, target)) {
      files.forEach((f) => fs.rm(path.join(FILES_DIR, f.rel), { force: true }, () => {}));
      return send(res, 400, { error: 'Destinataire invalide' });
    }
    const created = [];
    if (text && text.trim()) created.push(createTextItem(me, target, text.replace(/\r\n/g, '\n')));
    created.push(...insertFileItems(me, target, files, false));
    if (!created.length) return send(res, 400, { error: 'Rien à envoyer' });
    created.forEach(publish);
    return send(res, 201, { items: created.map((it) => publicItem(it, me)) });
  }

  // Actions sur un élément
  const im = /^\/api\/items\/([\w-]+)(\/[a-z]+)?$/.exec(p);
  if (im) {
    const it = db.prepare('SELECT * FROM items WHERE id = ?').get(im[1]);
    if (!it || !canSee(it, me)) return send(res, 404, { error: 'Introuvable' });
    const action = im[2] || '';

    if (action === '/file' && (m === 'GET' || m === 'HEAD')) {
      const take = url.searchParams.get('take') === '1' && it.sender_id !== me.id;
      return serveItemFile(req, res, it, me, { take, inline: url.searchParams.get('inline') === '1' });
    }
    if (action === '/retrieve' && m === 'POST') {
      if (it.sender_id !== me.id) markRetrieved(it, me.id);
      return send(res, 200, { ok: true });
    }
    if (action === '/resend' && m === 'POST') {
      const body = await readJson(req);
      if (!validTarget(me, body.target)) return send(res, 400, { error: 'Destinataire invalide' });
      let copy;
      if (it.type !== 'file') copy = createTextItem(me, body.target, it.text);
      else {
        if (it.file_deleted) return send(res, 410, { error: 'Fichier supprimé' });
        const nid = newId();
        await fs.promises.copyFile(path.join(FILES_DIR, it.file_path), path.join(FILES_DIR, nid));
        copy = insertFileItems(me, body.target, [{ id: nid, rel: nid, name: it.file_name, mime: it.mime, size: it.file_size }], false)[0];
      }
      publish(copy);
      return send(res, 201, { item: publicItem(copy, me) });
    }
    if (action === '' && m === 'DELETE') {
      if (it.sender_id !== me.id) return send(res, 403, { error: 'Seul l’expéditeur peut supprimer' });
      const targets = recipientsOf(it);
      removeFile(it);
      db.prepare('DELETE FROM receipts WHERE item_id = ?').run(it.id);
      db.prepare('DELETE FROM items WHERE id = ?').run(it.id);
      notify([me.id, ...targets], 'change');
      return send(res, 200, { ok: true });
    }
  }

  // Temps réel
  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const wasOnline = clients.has(me.id);
    if (!clients.has(me.id)) clients.set(me.id, new Set());
    clients.get(me.id).add(res);
    if (!wasOnline) broadcastDevices();
    req.on('close', () => {
      const set = clients.get(me.id);
      if (set) { set.delete(res); if (!set.size) { clients.delete(me.id); broadcastDevices(); } }
    });
    return;
  }

  // Abonnement aux notifications
  if (p === '/api/push' && m === 'POST') {
    const body = await readJson(req);
    if (!body.subscription || !body.subscription.endpoint) return send(res, 400, { error: 'Abonnement invalide' });
    db.prepare('INSERT OR REPLACE INTO push_subs (endpoint, device_id, sub) VALUES (?, ?, ?)').run(body.subscription.endpoint, me.id, JSON.stringify(body.subscription));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push' && m === 'DELETE') {
    const body = await readJson(req);
    if (body.endpoint) db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND device_id = ?').run(body.endpoint, me.id);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'Introuvable' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(res, e.message === 'too_large' ? 413 : 500, { error: 'Erreur serveur' });
    else res.end();
  });
});
server.requestTimeout = 0; // gros fichiers : pas de délai maximal
server.listen(PORT, HOST, () => {
  console.log(`Relay écoute sur http://${HOST}:${PORT}  (données : ${DATA_DIR})`);
});
