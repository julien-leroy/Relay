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
const integrations = require('./integrations');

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
  target TEXT,               -- 'all' (benne commune) ou 'some' (voir item_targets)
  type TEXT NOT NULL,        -- text | link | file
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
CREATE INDEX IF NOT EXISTS items_created ON items(created_at);
CREATE TABLE IF NOT EXISTS item_targets (
  item_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  PRIMARY KEY (item_id, device_id)
);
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

// Migrations : colonnes ajoutées au fil des versions
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('items', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
addColumn('items', 'folder', 'INTEGER NOT NULL DEFAULT 0');
addColumn('items', 'link_title', 'TEXT');
addColumn('items', 'link_desc', 'TEXT');
addColumn('items', 'link_image', 'TEXT');
addColumn('items', 'link_site', 'TEXT');
addColumn('devices', 'default_targets', "TEXT NOT NULL DEFAULT '[]'");
db.exec(`CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  updated_by TEXT
)`);

// Migration v0.1 : un seul destinataire stocké dans items.target
for (const it of db.prepare("SELECT id, target FROM items WHERE target IS NOT NULL AND target NOT IN ('all', 'some')").all()) {
  db.prepare('INSERT OR IGNORE INTO item_targets (item_id, device_id) VALUES (?, ?)').run(it.id, it.target);
  db.prepare("UPDATE items SET target = 'some' WHERE id = ?").run(it.id);
}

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
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(isObj ? JSON.stringify(body) : body);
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

const EXT_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', heic: 'image/heic',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  sh: 'application/x-sh', py: 'text/x-python', js: 'text/javascript', html: 'text/html', css: 'text/css', xml: 'application/xml',
  yml: 'text/yaml', yaml: 'text/yaml', log: 'text/plain', conf: 'text/plain', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg'
};
const guessMime = (name, given) => (!given || given === 'application/octet-stream')
  ? EXT_MIME[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' : given;
const isUrl = (t) => /^https?:\/\/\S+$/i.test(t.trim());
const COLORS = ['#2DB29A', '#EA7E2C', '#7C5CD6', '#3B82C4', '#D94F70', '#22394E'];
const KINDS = ['phone', 'laptop', 'desktop', 'server', 'tablet'];
const allDeviceIds = () => db.prepare('SELECT id FROM devices').all().map((r) => r.id);
const deviceBrief = (id) => db.prepare('SELECT id, name, color, kind FROM devices WHERE id = ?').get(id)
  || { id, name: 'Appareil supprimé', color: '#8C9AA5', kind: 'laptop' };

function publicDevice(d) {
  return { id: d.id, name: d.name, kind: d.kind, color: d.color, online: clients.has(d.id), lastSeen: d.last_seen };
}
const defaultTargetsOf = (d) => { try { return JSON.parse(d.default_targets || '[]'); } catch { return []; } };

const targetsOf = (it) => db.prepare('SELECT device_id FROM item_targets WHERE item_id = ?').all(it.id).map((r) => r.device_id);

// Appareils qui doivent recevoir un élément.
function recipientsOf(it) {
  if (it.target === 'all') return db.prepare('SELECT id FROM devices WHERE id != ? AND created_at <= ?').all(it.sender_id, it.created_at).map((r) => r.id);
  return targetsOf(it);
}

function publicItem(it, me) {
  const recipients = recipientsOf(it);
  const receipts = db.prepare('SELECT device_id, at FROM receipts WHERE item_id = ? ORDER BY at').all(it.id)
    .map((r) => ({ ...deviceBrief(r.device_id), at: r.at }));
  const mine = receipts.find((r) => r.id === me.id);
  return {
    id: it.id, type: it.type, text: it.text, fileName: it.file_name, fileSize: it.file_size, mime: it.mime,
    fileDeleted: !!it.file_deleted, big: it.type === 'file' && it.file_size > BIG_FILE_BYTES,
    createdAt: it.created_at, expiresAt: it.expires_at,
    pinned: !!it.pinned, folder: !!it.folder,
    preview: it.link_title || it.link_image ? { title: it.link_title, desc: it.link_desc, image: it.link_image, site: it.link_site } : null,
    toAll: it.target === 'all',
    sender: deviceBrief(it.sender_id),
    targets: it.target === 'all' ? [] : targetsOf(it).map(deviceBrief),
    receipts,
    sentByMe: it.sender_id === me.id,
    forMe: it.sender_id !== me.id && recipients.includes(me.id),
    retrievedByMe: mine ? mine.at : null
  };
}

function removeFile(it) {
  if (it.file_path) fs.rm(path.join(FILES_DIR, it.file_path), { force: true }, () => {});
}

// Marque un élément comme récupéré, et supprime les gros fichiers quand tous les destinataires l'ont pris.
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
  notify(allDeviceIds(), 'change');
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
const broadcastDevices = () => notify(allDeviceIds(), 'devices');

setInterval(() => { for (const set of clients.values()) for (const res of set) res.write(': ping\n\n'); }, 25000);

// ---------- Notifications push ----------
function humanSize(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' Go';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' Mo';
  if (n >= 1e3) return Math.round(n / 1e3) + ' Ko';
  return n + ' o';
}
function preview(it) {
  if (it.type === 'file') return `${it.file_name} · ${humanSize(it.file_size)}`;
  const t = (it.text || '').replace(/\s+/g, ' ').trim();
  return t.length > 120 ? t.slice(0, 117) + '…' : t;
}

async function pushNew(it) {
  const sender = deviceBrief(it.sender_id);
  const payload = JSON.stringify({
    title: `Relay · de ${sender.name}`, body: preview(it), tag: it.id,
    id: it.id, type: it.type, folder: !!it.folder,
    text: it.type !== 'file' && (it.text || '').length <= 3000 ? it.text : null
  });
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
  notify(allDeviceIds(), 'change', { item: it.id, from: it.sender_id, to: recipientsOf(it) });
  pushNew(it).catch((e) => console.warn('[push]', e.message));
}

// ---------- Destinataires ----------
// Liste vide ou absente = benne commune (tous). Sinon, liste d'identifiants d'appareils.
function parseTargets(me, raw) {
  let list = raw;
  if (raw === 'default') list = defaultTargetsOf(me).filter((id) => db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id));
  else if (typeof raw === 'string') list = raw === 'all' ? [] : raw.split(',');
  if (!Array.isArray(list)) list = [];
  list = [...new Set(list.map((s) => String(s).trim()).filter((s) => s && s !== 'all'))];
  if (!list.length) return { all: true, ids: [] };
  const ids = list.filter((id) => id !== me.id && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id));
  if (!ids.length) return null;
  return { all: false, ids };
}

function insertItem(fields, targets) {
  const t = now();
  const row = {
    file_name: null, file_size: null, mime: null, file_path: null, text: null, folder: 0,
    ...fields, target: targets.all ? 'all' : 'some', created_at: t, expires_at: t + RETENTION_DAYS * DAY, draft: 0
  };
  db.prepare(`INSERT INTO items (id, sender_id, target, type, text, file_name, file_size, mime, file_path, created_at, expires_at, draft, folder)
              VALUES (@id, @sender_id, @target, @type, @text, @file_name, @file_size, @mime, @file_path, @created_at, @expires_at, @draft, @folder)`).run(row);
  for (const d of targets.ids) db.prepare('INSERT OR IGNORE INTO item_targets (item_id, device_id) VALUES (?, ?)').run(row.id, d);
  return db.prepare('SELECT * FROM items WHERE id = ?').get(row.id);
}

function createTextItem(me, targets, text) {
  const link = isUrl(text);
  const it = insertItem({ id: newId(), sender_id: me.id, type: link ? 'link' : 'text', text: link ? text.trim() : text }, targets);
  if (link) fetchPreview(it).catch(() => {});
  return it;
}

function insertFileItems(me, targets, files, folder = false) {
  return files.map((f) => insertItem({
    id: f.id, sender_id: me.id, type: 'file', file_name: f.name, file_size: f.size, mime: f.mime, file_path: f.rel,
    folder: folder || f.folder ? 1 : 0
  }, targets));
}

// ---------- Aperçu des liens (titre, description, image) ----------
function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|#39);/gi, (m, e) => {
    const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  }).trim();
}
async function fetchPreview(it) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(it.text, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Relay link preview)', Accept: 'text/html' } });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) return;
    const reader = res.body.getReader(); let html = ''; const dec = new TextDecoder();
    while (html.length < 400000) { const { done, value } = await reader.read(); if (done) break; html += dec.decode(value, { stream: true }); if (/<\/head>/i.test(html)) break; }
    ctl.abort();
    const meta = (prop) => {
      const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
      const tag = html.match(re)?.[0]; return tag ? decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] || '') : '';
    };
    const title = meta('og:title') || meta('twitter:title') || decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '');
    const desc = meta('og:description') || meta('description') || meta('twitter:description');
    let image = meta('og:image') || meta('twitter:image');
    if (image) { try { image = new URL(image, res.url).href; } catch { image = ''; } }
    if (image && !image.startsWith('https://')) image = '';
    const site = meta('og:site_name') || new URL(res.url).hostname.replace(/^www\./, '');
    if (!title && !image) return;
    db.prepare('UPDATE items SET link_title = ?, link_desc = ?, link_image = ?, link_site = ? WHERE id = ?')
      .run(title.slice(0, 300), desc.slice(0, 500), image || null, site.slice(0, 100), it.id);
    notify(allDeviceIds(), 'change');
  } finally { clearTimeout(timer); }
}

// Reçoit un formulaire multipart (fichiers + champs) en streaming direct sur le disque.
function receiveMultipart(req) {
  return new Promise((resolve, reject) => {
    let bb;
    try { bb = Busboy({ headers: req.headers, defParamCharset: 'utf8' }); } catch (e) { return reject(e); }
    const fields = {}; const files = []; const writes = [];
    bb.on('field', (name, val) => { fields[name] = val; });
    bb.on('file', (name, stream, info) => {
      const id = newId();
      const dest = path.join(FILES_DIR, id);
      let size = 0;
      const out = fs.createWriteStream(dest);
      stream.on('data', (c) => { size += c.length; });
      stream.pipe(out);
      writes.push(new Promise((ok, ko) => {
        out.on('finish', () => {
          if (!info.filename) { fs.rm(dest, { force: true }, () => {}); return ok(); }
          files.push({ id, rel: id, name: info.filename, mime: guessMime(info.filename, info.mimeType), size });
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

function deleteItem(it) {
  removeFile(it);
  db.prepare('DELETE FROM receipts WHERE item_id = ?').run(it.id);
  db.prepare('DELETE FROM item_targets WHERE item_id = ?').run(it.id);
  db.prepare('DELETE FROM items WHERE id = ?').run(it.id);
}

// Éléments non épinglés que tous leurs destinataires ont déjà récupérés.
function retrievedByAll() {
  return db.prepare('SELECT * FROM items WHERE pinned = 0 AND draft = 0').all().filter((it) => {
    const need = recipientsOf(it);
    if (!need.length) return false;
    const got = new Set(db.prepare('SELECT device_id FROM receipts WHERE item_id = ?').all(it.id).map((r) => r.device_id));
    return need.every((id) => got.has(id));
  });
}

// ---------- Nettoyage (rétention) ----------
function cleanup() {
  const old = db.prepare('SELECT * FROM items WHERE pinned = 0 AND expires_at < ?').all(now());
  for (const it of old) deleteItem(it);
  const known = new Set(db.prepare('SELECT file_path FROM items WHERE file_path IS NOT NULL').all().map((r) => r.file_path));
  for (const f of fs.readdirSync(FILES_DIR)) {
    const p = path.join(FILES_DIR, f);
    if (!known.has(f) && now() - fs.statSync(p).mtimeMs > DAY) fs.rm(p, { force: true }, () => {});
  }
  if (old.length) { console.log(`[nettoyage] ${old.length} élément(s) expiré(s) supprimé(s)`); notify(allDeviceIds(), 'change'); }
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
      if (!path.extname(rel)) return serveStatic(req, res, '/index.html');
      return send(res, 404, 'Introuvable');
    }
    const ext = path.extname(file);
    const noCache = ['.html', '.js', '.css', '.webmanifest'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=604800'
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
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range && !take) {
      const start = range[1] ? parseInt(range[1], 10) : 0;
      const end = range[2] ? Math.min(parseInt(range[2], 10), st.size - 1) : st.size - 1;
      if (start > end) return send(res, 416, 'Plage invalide', { 'Content-Range': `bytes */${st.size}` });
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
      return fs.createReadStream(p, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(p).pipe(res);
    if (take) {
      // Récupération comptée seulement quand le fichier a été entièrement envoyé.
      res.on('finish', () => {
        const fresh = db.prepare('SELECT * FROM items WHERE id = ?').get(it.id);
        if (fresh) markRetrieved(fresh, me.id);
      });
    }
  });
}

const BOX_SQL = `
  SELECT i.* FROM items i
  WHERE i.draft = 0 AND i.sender_id != @me AND (i.expires_at > @now OR i.pinned = 1) AND i.file_deleted = 0
    AND ((i.target = 'all' AND i.created_at >= @joined) OR EXISTS (SELECT 1 FROM item_targets t WHERE t.item_id = i.id AND t.device_id = @me))
    AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.item_id = i.id AND r.device_id = @me)
  ORDER BY i.created_at DESC`;

// ---------- Routeur ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://relay.local');
  const p = url.pathname;
  const m = req.method;

  if (!p.startsWith('/api/')) return serveStatic(req, res, p);

  if (p === '/api/config' && m === 'GET') {
    return send(res, 200, { colors: COLORS, kinds: KINDS, retentionDays: RETENTION_DAYS, bigFileBytes: BIG_FILE_BYTES, vapidPublicKey: vapid.publicKey });
  }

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

  const me = authDevice(req);
  if (!me) return send(res, 401, { error: 'Appareil inconnu' });

  if (p === '/api/me' && m === 'GET') return send(res, 200, { device: publicDevice(me), defaultTargets: defaultTargetsOf(me) });

  if (p === '/api/me' && m === 'PATCH') {
    const body = await readJson(req);
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 40) : me.name;
    const color = COLORS.includes(body.color) ? body.color : me.color;
    const kind = KINDS.includes(body.kind) ? body.kind : me.kind;
    if (!name) return send(res, 400, { error: 'Nom requis' });
    if (Array.isArray(body.defaultTargets)) {
      const ids = body.defaultTargets.map(String).filter((id) => id !== me.id).slice(0, 50);
      db.prepare('UPDATE devices SET default_targets = ? WHERE id = ?').run(JSON.stringify(ids), me.id);
      if (body.name === undefined && body.color === undefined && body.kind === undefined) return send(res, 200, { ok: true });
    }
    db.prepare('UPDATE devices SET name = ?, color = ?, kind = ? WHERE id = ?').run(name, color, kind, me.id);
    broadcastDevices();
    return send(res, 200, { device: publicDevice({ ...me, name, color, kind }) });
  }

  if (p === '/api/me' && m === 'DELETE') {
    db.prepare('DELETE FROM push_subs WHERE device_id = ?').run(me.id);
    db.prepare('DELETE FROM item_targets WHERE device_id = ?').run(me.id);
    db.prepare('DELETE FROM devices WHERE id = ?').run(me.id);
    broadcastDevices();
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'relay_token=; Path=/; Max-Age=0' });
  }

  if (p === '/api/devices' && m === 'GET') {
    const list = db.prepare('SELECT * FROM devices ORDER BY created_at').all().map(publicDevice);
    return send(res, 200, { devices: list, me: me.id });
  }

  // Boîte : ce qui m'attend (benne commune + envois ciblés)
  if (p === '/api/box' && m === 'GET') {
    const rows = db.prepare(BOX_SQL).all({ me: me.id, now: now(), joined: me.created_at });
    return send(res, 200, { items: rows.map((it) => publicItem(it, me)) });
  }

  // Archive partagée : tout ce qui a été envoyé par tout le monde, sur la durée de conservation
  if (p === '/api/archive' && m === 'GET') {
    const rows = db.prepare('SELECT * FROM items WHERE draft = 0 AND (expires_at > ? OR pinned = 1) ORDER BY created_at DESC LIMIT 1000').all(now());
    return send(res, 200, { items: rows.map((it) => publicItem(it, me)) });
  }

  // Envoi
  if (p === '/api/items' && m === 'POST') {
    const ctype = req.headers['content-type'] || '';
    let rawTargets, text, files = [];
    if (ctype.startsWith('multipart/form-data')) {
      const r = await receiveMultipart(req);
      rawTargets = r.fields.targets ?? r.fields.target; text = r.fields.text; files = r.files;
      if (r.fields.folder === '1') files.forEach((f) => { f.folder = true; });
    } else {
      const body = await readJson(req);
      rawTargets = body.targets ?? body.target; text = body.text;
    }
    const targets = parseTargets(me, rawTargets);
    if (!targets) {
      files.forEach((f) => fs.rm(path.join(FILES_DIR, f.rel), { force: true }, () => {}));
      return send(res, 400, { error: 'Destinataire invalide' });
    }
    const created = [];
    if (text && text.trim()) created.push(createTextItem(me, targets, text.replace(/\r\n/g, '\n')));
    created.push(...insertFileItems(me, targets, files));
    if (!created.length) return send(res, 400, { error: 'Rien à envoyer' });
    created.forEach(publish);
    return send(res, 201, { items: created.map((it) => publicItem(it, me)) });
  }

  // Actions sur un élément (l'archive est partagée : tous les appareils y ont accès)
  const im = /^\/api\/items\/([\w-]+)(\/[a-z]+)?$/.exec(p);
  if (im) {
    const it = db.prepare('SELECT * FROM items WHERE id = ? AND draft = 0').get(im[1]);
    if (!it) return send(res, 404, { error: 'Introuvable' });
    const action = im[2] || '';
    const isRecipient = it.sender_id !== me.id && recipientsOf(it).includes(me.id);

    if (action === '/file' && (m === 'GET' || m === 'HEAD')) {
      const take = url.searchParams.get('take') === '1' && isRecipient;
      return serveItemFile(req, res, it, me, { take, inline: url.searchParams.get('inline') === '1' });
    }
    if (action === '/retrieve' && m === 'POST') {
      if (isRecipient) markRetrieved(it, me.id);
      return send(res, 200, { ok: true });
    }
    if (action === '/resend' && m === 'POST') {
      const body = await readJson(req);
      const targets = parseTargets(me, body.targets ?? body.target);
      if (!targets) return send(res, 400, { error: 'Destinataire invalide' });
      let copy;
      if (it.type !== 'file') copy = createTextItem(me, targets, it.text);
      else {
        if (it.file_deleted) return send(res, 410, { error: 'Fichier supprimé' });
        const nid = newId();
        await fs.promises.copyFile(path.join(FILES_DIR, it.file_path), path.join(FILES_DIR, nid));
        copy = insertFileItems(me, targets, [{ id: nid, rel: nid, name: it.file_name, mime: it.mime, size: it.file_size, folder: !!it.folder }])[0];
      }
      publish(copy);
      return send(res, 201, { item: publicItem(copy, me) });
    }
    if (action === '/pin' && m === 'POST') {
      const body = await readJson(req);
      const pinned = body.pinned === undefined ? !it.pinned : !!body.pinned;
      // Désépinglé après la date d'expiration : on laisse encore 24 h avant le ménage.
      const expires = !pinned && it.expires_at < now() + DAY ? now() + DAY : it.expires_at;
      db.prepare('UPDATE items SET pinned = ?, expires_at = ? WHERE id = ?').run(pinned ? 1 : 0, expires, it.id);
      notify(allDeviceIds(), 'change');
      return send(res, 200, { pinned });
    }
    if (action === '' && m === 'DELETE') {
      if (it.sender_id !== me.id) return send(res, 403, { error: 'Seul l’expéditeur peut supprimer' });
      deleteItem(it);
      notify(allDeviceIds(), 'change');
      return send(res, 200, { ok: true });
    }
  }

  // Temps réel
  if (p === '/api/events' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const wasOnline = clients.has(me.id);
    if (!wasOnline) clients.set(me.id, new Set());
    clients.get(me.id).add(res);
    if (!wasOnline) broadcastDevices();
    req.on('close', () => {
      const set = clients.get(me.id);
      if (set) { set.delete(res); if (!set.size) { clients.delete(me.id); broadcastDevices(); } }
    });
    return;
  }

  // ---------- Notes partagées ----------
  if (p === '/api/notes' && m === 'GET') {
    const notes = db.prepare('SELECT * FROM notes ORDER BY updated_at DESC').all()
      .map((n) => ({ id: n.id, title: n.title, body: n.body, updatedAt: n.updated_at, updatedBy: n.updated_by ? deviceBrief(n.updated_by) : null }));
    return send(res, 200, { notes });
  }
  if (p === '/api/notes' && m === 'POST') {
    const body = await readJson(req);
    const n = { id: newId(), title: String(body.title || '').slice(0, 200), body: String(body.body || '').slice(0, 200000), updated_at: now(), updated_by: me.id };
    db.prepare('INSERT INTO notes (id, title, body, updated_at, updated_by) VALUES (@id, @title, @body, @updated_at, @updated_by)').run(n);
    notify(allDeviceIds(), 'notes', { id: n.id, by: me.id });
    return send(res, 201, { id: n.id, updatedAt: n.updated_at });
  }
  const nm = /^\/api\/notes\/([\w-]+)$/.exec(p);
  if (nm) {
    const n = db.prepare('SELECT * FROM notes WHERE id = ?').get(nm[1]);
    if (!n) return send(res, 404, { error: 'Note introuvable' });
    if (m === 'PUT') {
      const body = await readJson(req);
      const t = now();
      db.prepare('UPDATE notes SET title = ?, body = ?, updated_at = ?, updated_by = ? WHERE id = ?')
        .run(String(body.title ?? n.title).slice(0, 200), String(body.body ?? n.body).slice(0, 200000), t, me.id, n.id);
      notify(allDeviceIds(), 'notes', { id: n.id, by: me.id });
      return send(res, 200, { updatedAt: t });
    }
    if (m === 'DELETE') {
      db.prepare('DELETE FROM notes WHERE id = ?').run(n.id);
      notify(allDeviceIds(), 'notes', { id: n.id, by: me.id });
      return send(res, 200, { ok: true });
    }
  }

  // ---------- Stockage ----------
  if (p === '/api/storage' && m === 'GET') {
    const st = db.prepare(`SELECT COUNT(*) AS items, SUM(pinned) AS pinned,
      COALESCE(SUM(CASE WHEN type = 'file' AND file_deleted = 0 THEN file_size ELSE 0 END), 0) AS bytes,
      SUM(CASE WHEN type = 'file' AND file_deleted = 0 THEN 1 ELSE 0 END) AS files FROM items WHERE draft = 0`).get();
    let disk = null;
    try { const f = fs.statfsSync(DATA_DIR); disk = { free: f.bavail * f.bsize, total: f.blocks * f.bsize }; } catch { /* Node < 18.15 */ }
    return send(res, 200, { ...st, pinned: st.pinned || 0, disk, retrievableByAll: retrievedByAll().length });
  }
  if (p === '/api/storage/purge' && m === 'POST') {
    const body = await readJson(req);
    let list = [];
    if (body.mode === 'retrieved') list = retrievedByAll();
    else if (body.mode === 'files') list = db.prepare("SELECT * FROM items WHERE pinned = 0 AND type = 'file' AND file_deleted = 0").all();
    else if (body.mode === 'all') list = db.prepare('SELECT * FROM items WHERE pinned = 0').all();
    else return send(res, 400, { error: 'Mode inconnu' });
    list.forEach(deleteItem);
    notify(allDeviceIds(), 'change');
    return send(res, 200, { deleted: list.length });
  }

  // ---------- Intégrations clic droit (scripts propres à cet appareil) ----------
  const ig = /^\/api\/integrations\/(macos|windows|linux)$/.exec(p);
  if (ig && m === 'GET') {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const origin = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
    const out = integrations.build(ig[1], { server: origin, token: me.token, device: me.name });
    return send(res, 200, out.content, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${out.filename}"`
    });
  }

  // Abonnement aux notifications
  if (p === '/api/push' && m === 'GET') {
    const n = db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE device_id = ?').get(me.id).n;
    return send(res, 200, { subscriptions: n });
  }
  if (p === '/api/push' && m === 'POST') {
    const body = await readJson(req);
    if (!body.subscription || !body.subscription.endpoint) return send(res, 400, { error: 'Abonnement invalide' });
    db.prepare('INSERT OR REPLACE INTO push_subs (endpoint, device_id, sub) VALUES (?, ?, ?)').run(body.subscription.endpoint, me.id, JSON.stringify(body.subscription));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push' && m === 'DELETE') {
    const body = await readJson(req);
    if (body.endpoint) db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND device_id = ?').run(body.endpoint, me.id);
    else db.prepare('DELETE FROM push_subs WHERE device_id = ?').run(me.id);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/test' && m === 'POST') {
    const subs = db.prepare('SELECT * FROM push_subs WHERE device_id = ?').all(me.id);
    let ok = 0;
    for (const row of subs) {
      try { await webpush.sendNotification(JSON.parse(row.sub), JSON.stringify({ title: 'Relay', body: 'Les notifications fonctionnent sur cet appareil.', tag: 'test' })); ok++; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(row.endpoint); }
    }
    return send(res, ok ? 200 : 409, ok ? { ok } : { error: 'Aucun abonnement actif sur cet appareil' });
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
