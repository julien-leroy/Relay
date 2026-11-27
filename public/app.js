// Relay — interface web (sans framework, sans build).
import { Zip, ZipPassThrough, Unzip, UnzipInflate, UnzipPassThrough } from '/vendor/fflate.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

const ICONS = {
  phone: svg('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>'),
  laptop: svg('<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/>'),
  desktop: svg('<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>'),
  server: svg('<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>'),
  tablet: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>'),
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  upload: svg('<path d="M12 15V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 19h14"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  open: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
  check: svg('<path d="M5 12l5 5 9-10"/>'),
  resend: svg('<path d="M4 12l16-8-6 16-2-6z"/><path d="M12 14l8-10"/>'),
  all: svg('<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a12 12 0 0 1 0 16M12 4a12 12 0 0 0 0 16"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  extract: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5L12 16l2.5-2.5"/>'),
  pin: svg('<path d="M9 4h6l-1 6 4 3v2H6v-2l4-3zM12 15v6"/>'),
  note: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>')
};
const KIND_LABEL = { phone: 'Téléphone', laptop: 'Portable', desktop: 'Fixe', server: 'Serveur', tablet: 'Tablette' };

// ---------- Préférences locales (par appareil) ----------
const DEFAULT_PREFS = { pasteAnywhere: true, dragDrop: true, shortcuts: true, showPin: true, badge: true, sound: false };
const prefs = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('relay.prefs') || '{}') };
const savePrefs = () => localStorage.setItem('relay.prefs', JSON.stringify(prefs));

const state = {
  config: null, me: null, devices: [], box: [], archive: [],
  view: 'box', filter: 'all', search: '',
  pending: { files: [], folders: [] },
  notes: [], notesLoaded: false,
  selected: new Set(JSON.parse(localStorage.getItem('relay.selected') || '[]')),
  busy: new Set(), seenBox: null,
  pip: null, pipSent: null, installPrompt: null, connected: false
};
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; });
window.addEventListener('appinstalled', () => { state.installPrompt = null; toast('Relay est installé'); });
const saveSelected = () => localStorage.setItem('relay.selected', JSON.stringify([...state.selected]));

// ---------- API ----------
async function api(path, opts = {}) {
  const init = { credentials: 'same-origin', ...opts };
  if (opts.json !== undefined) {
    init.method = init.method || 'POST';
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, init);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) { const e = new Error(data?.error || res.statusText); e.status = res.status; throw e; }
  return data;
}

// ---------- Formatage ----------
function humanSize(n) {
  if (n == null) return '';
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' Go';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' Mo';
  if (n >= 1e3) return Math.round(n / 1e3) + ' Ko';
  return n + ' o';
}
function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}
const looksLikeCode = (t) => /\n/.test(t.trim()) || /^\s*(\$ |sudo |cd |ls|git |docker |npm |npx |pnpm |yarn |apt|systemctl |journalctl |curl |wget |ssh |scp |cat |echo |chmod |chown |mkdir |rm |cp |mv |export |python3? |node |brew |kubectl )/.test(t) || /[|&;]{1,2}\s|\s>{1,2}\s|`/.test(t);
const isImage = (it) => it.type === 'file' && !it.folder && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(it.mime || '');
const TEXT_EXT = /\.(txt|md|sh|bash|zsh|py|js|ts|json|ya?ml|toml|ini|conf|cfg|env|log|csv|xml|html|css|sql|rb|go|rs|php|java|c|h|cpp|service|caddyfile)$/i;
const isTextFile = (it) => it.type === 'file' && it.fileSize < 2e6 && (/^text\/|json|xml|javascript|x-sh|yaml|toml/.test(it.mime || '') || TEXT_EXT.test(it.fileName || ''));
const kindOf = (it) => it.type === 'link' ? 'Lien' : it.type === 'file' ? (it.folder ? 'Dossier' : isImage(it) ? 'Image' : 'Fichier') : looksLikeCode(it.text || '') ? 'Commande' : 'Texte';
const fileUrl = (it, extra = '') => `/api/items/${it.id}/file${extra}`;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ---------- Presse-papiers ----------
async function copyText(text, nav = navigator) {
  const t = text.replace(/\n+$/, '');
  try { await nav.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
async function copyImage(it) {
  const png = (async () => {
    const blob = await (await fetch(fileUrl(it, '?inline=1'))).blob();
    if (blob.type === 'image/png') return blob;
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return await new Promise((ok) => c.toBlob(ok, 'image/png'));
  })();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
function download(url) {
  const a = document.createElement('a'); a.href = url; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}

// ---------- Actions sur un élément (boîte et archive) ----------
// Renvoie la liste des actions possibles : [{ id, icon, label, primary }]
function actionsFor(it) {
  const a = [];
  if (it.type === 'text') a.push({ id: 'copy', icon: ICONS.copy, label: 'Copier', primary: true });
  if (it.type === 'link') {
    a.push({ id: 'open', icon: ICONS.open, label: 'Ouvrir', primary: true });
    a.push({ id: 'copy', icon: ICONS.copy, label: 'Copier le lien' });
  }
  if (it.type === 'file' && !it.fileDeleted && it.folder) {
    if ('showDirectoryPicker' in window) a.push({ id: 'extract', icon: ICONS.extract, label: 'Enregistrer le dossier (décompressé)', primary: true });
    a.push({ id: 'download', icon: ICONS.download, label: 'Télécharger le .zip', primary: !('showDirectoryPicker' in window) });
    return a;
  }
  if (it.type === 'file' && !it.fileDeleted) {
    if (isImage(it)) a.push({ id: 'copy', icon: ICONS.copy, label: "Copier l'image", primary: true });
    else if (isTextFile(it)) a.push({ id: 'copy', icon: ICONS.copy, label: 'Copier le contenu' });
    else a.push({ id: 'copy', icon: ICONS.copy, label: 'Copier le lien du fichier' });
    a.push({ id: 'download', icon: ICONS.download, label: 'Télécharger', primary: !isImage(it) });
  }
  return a;
}

async function runAction(it, action, btn) {
  const needsReceipt = it.forMe && !it.retrievedByMe;
  const flash = (ok, txt) => {
    if (!btn) return;
    btn.classList.add(ok ? 'ok' : 'ko');
    const old = btn.getAttribute('data-tip');
    btn.setAttribute('data-tip', txt);
    setTimeout(() => { btn.classList.remove('ok', 'ko'); btn.setAttribute('data-tip', old); }, 1300);
  };
  try {
    if (action === 'download') {
      download(fileUrl(it, needsReceipt ? '?take=1' : ''));
      flash(true, 'Téléchargement lancé');
      return true; // le serveur compte la récupération à la fin du transfert
    }
    if (action === 'extract') {
      await extractFolder(it, needsReceipt);
      flash(true, 'Dossier enregistré');
      return true;
    }
    if (action === 'open') window.open(it.text, '_blank', 'noopener');
    if (action === 'copy') {
      if (it.type === 'text' || it.type === 'link') { if (!(await copyText(it.text))) throw new Error(); }
      else if (isImage(it)) await copyImage(it);
      else if (isTextFile(it)) await copyText(await (await fetch(fileUrl(it, '?inline=1'))).text());
      else await copyText(new URL(fileUrl(it), location.href).href);
    }
    flash(true, action === 'open' ? 'Ouvert' : 'Copié');
    if (needsReceipt) await api(`/api/items/${it.id}/retrieve`, { method: 'POST' });
    return true;
  } catch (err) {
    if (err?.name === 'AbortError') return false; // sélecteur de dossier fermé
    flash(false, 'Impossible');
    toast(action === 'extract' ? `Décompression impossible : ${err?.message || 'erreur'}` : action === 'copy' ? 'Copie impossible : Relay doit être ouvert en HTTPS.' : 'Action impossible sur cet appareil.');
    return false;
  }
}

function pinButton(it) {
  const label = it.pinned ? 'Désépingler' : 'Épingler (conservé sans limite)';
  return `<button type="button" class="act ${it.pinned ? 'pinned' : ''}" data-act="pin" data-id="${it.id}" aria-pressed="${it.pinned}" aria-label="${label}" data-tip="${label}">${ICONS.pin}</button>`;
}
function actionButtons(it, { done = false } = {}) {
  const btns = actionsFor(it).map((a) => `
    <button type="button" class="act ${a.primary ? 'primary-act' : ''}" data-act="${a.id}" data-id="${it.id}" aria-label="${esc(a.label)}" data-tip="${esc(a.label)}">${a.icon}</button>`);
  if (done) btns.push(`<button type="button" class="act" data-act="done" data-id="${it.id}" aria-label="Marquer comme récupéré" data-tip="Marquer comme récupéré">${ICONS.check}</button>`);
  return btns.join('');
}

// ---------- Toast ----------
let toastTimer;
function toast(msg, action, ms) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { el.hidden = true; action.run(); };
    el.appendChild(b);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || (action ? 5000 : 2600));
}

// ---------- Son et pastille ----------
function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.12 + 0.25);
      o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + i * 0.12); o.stop(ctx.currentTime + i * 0.12 + 0.3);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* son indisponible */ }
}
function updateBadge() {
  if (!('setAppBadge' in navigator)) return;
  if (prefs.badge && state.box.length) navigator.setAppBadge(state.box.length).catch(() => {});
  else navigator.clearAppBadge().catch(() => {});
}

// ---------- Chargement ----------
async function loadDevices() {
  const d = await api('/api/devices');
  state.devices = d.devices;
  state.me = d.devices.find((x) => x.id === d.me) || state.me;
  const known = new Set(state.devices.map((x) => x.id));
  for (const id of state.selected) if (!known.has(id) || id === state.me?.id) state.selected.delete(id);
  saveSelected();
  renderMe(); renderTargets(); renderPip();
}
async function refresh() {
  const [box, archive] = await Promise.all([api('/api/box'), api('/api/archive')]);
  const fresh = state.seenBox ? box.items.filter((it) => !state.seenBox.has(it.id)) : [];
  state.seenBox = new Set(box.items.map((it) => it.id));
  state.box = box.items; state.archive = archive.items;
  if (fresh.length && prefs.sound) chime();
  renderBox(); renderArchive(); renderPip(); updateBadge();
}

// ---------- Rendu : en-tête ----------
function renderMe() {
  if (!state.me) return;
  $('#me-name').textContent = state.me.name;
  $('#me-dot').style.background = state.me.color;
  document.title = state.box.length ? `(${state.box.length}) Relay` : 'Relay';
}
function setView(v) {
  state.view = v;
  $('#view-box').hidden = v !== 'box';
  $('#view-archive').hidden = v !== 'archive';
  $('#view-notes').hidden = v !== 'notes';
  $('#tab-box').setAttribute('aria-selected', v === 'box');
  $('#tab-archive').setAttribute('aria-selected', v === 'archive');
  $('#tab-notes').setAttribute('aria-selected', v === 'notes');
  if (v === 'notes' && !state.notesLoaded) loadNotes();
}

// ---------- Rendu : destinataires ----------
const otherDevices = () => state.devices.filter((d) => d.id !== state.me?.id);
function deviceChip(d, selected, i, attr = 'data-toggle') {
  return `
    <button type="button" class="device-chip" ${attr}="${esc(d.id)}" aria-pressed="${selected}" title="${esc(d.name)}${d.online ? ' · en ligne' : ''}${i < 9 ? ` (touche ${i + 1})` : ''}">
      <span class="chip-icon" style="color:${esc(d.color)}">${ICONS[d.kind] || ICONS.laptop}</span>
      <span class="name">${esc(d.name)}</span>
      <span class="presence ${d.online ? 'on' : ''}" aria-hidden="true"></span>
      <span class="tick" aria-hidden="true">${ICONS.check}</span>
    </button>`;
}
function renderTargets() {
  const list = otherDevices();
  $('#targets').innerHTML = list.length
    ? list.map((d, i) => deviceChip(d, state.selected.has(d.id), i)).join('')
    : '<div class="targets-empty">Ouvre Relay sur un autre appareil pour le voir apparaître ici.</div>';
  const names = list.filter((d) => state.selected.has(d.id)).map((d) => d.name);
  $('#send-label').textContent = names.length ? `Envoyer à ${names.join(', ')}` : 'Envoyer à tous';
  $('#recipients-hint').textContent = names.length ? `${names.length} sélectionné${names.length > 1 ? 's' : ''} · touche un appareil pour le retirer` : 'Aucun sélectionné : tout le monde reçoit';
  $('#send-kbd').textContent = isMac ? '⌘↵' : 'Ctrl ↵';
}
let syncTimer;
function toggleTarget(id) {
  if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
  saveSelected(); renderTargets(); renderPip();
  // Le clic droit et le partage Android utilisent la même sélection : on la garde aussi côté serveur.
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => api('/api/me', { method: 'PATCH', json: { defaultTargets: [...state.selected] } }).catch(() => {}), 400);
}

// ---------- Rendu : boîte ----------
function linkPreview(it) {
  const p = it.preview;
  if (!p) return `<a class="link" href="${esc(it.text)}" target="_blank" rel="noopener">${esc(it.text)}</a>`;
  return `<a class="preview" href="${esc(it.text)}" target="_blank" rel="noopener">
    ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <span class="preview-text"><span class="preview-title">${esc(p.title || it.text)}</span>
      ${p.desc ? `<span class="preview-desc">${esc(p.desc)}</span>` : ''}
      <span class="preview-site">${esc(p.site || '')}</span></span>
  </a>`;
}
function itemBody(it) {
  if (it.type === 'link') return linkPreview(it);
  if (it.folder) return `<span class="file-row">${ICONS.folder}<span class="fname">${esc(it.fileName.replace(/\.zip$/i, ''))}</span><span class="fsize">${humanSize(it.fileSize)}</span></span>`;
  if (it.type === 'text') return looksLikeCode(it.text) ? `<pre class="code">${esc(it.text)}</pre>` : `<p class="prose">${esc(it.text)}</p>`;
  const img = isImage(it) && !it.fileDeleted ? `<img class="thumb" src="${fileUrl(it, '?inline=1')}" alt="" loading="lazy">` : '';
  return `${img}<span class="file-row">${ICONS.file}<span class="fname">${esc(it.fileName)}</span><span class="fsize">${humanSize(it.fileSize)}</span></span>`;
}
function routeLabel(it) {
  if (it.toAll) return 'à tous';
  return 'à ' + it.targets.map((t) => (t.id === state.me.id ? 'toi' : t.name)).join(', ');
}
function renderBox() {
  const list = $('#box-list');
  $('#box-count').textContent = state.box.length || '';
  $('#box-sub').textContent = state.box.length ? `${state.box.length} en attente` : '';
  renderMe();
  if (!state.box.length) {
    list.innerHTML = `<li class="empty"><img src="/img/symbole.webp" alt=""><br>Rien en attente.<br>Tout ce qui a été envoyé se trouve dans l'archive.</li>`;
    return;
  }
  list.innerHTML = state.box.map((it) => {
    const extra = it.type === 'text' && looksLikeCode(it.text) ? it.text.split('\n').length - 6 : 0;
    return `
    <li class="card" data-card="${it.id}">
      <span class="meta">
        <span class="dot" style="background:${esc(it.sender.color)}"></span>
        <span class="who">${esc(it.sender.name)}</span><span>${routeLabel(it)} · ${ago(it.createdAt)}</span>
        <span class="type-tag">${it.pinned ? '<span class="pin-tag">Épinglé</span>' : ''}${kindOf(it)}</span>
      </span>
      ${itemBody(it)}
      ${it.big ? `<span class="warn">Plus de ${humanSize(state.config.bigFileBytes)} · supprimé du serveur dès que tous les destinataires l'ont récupéré</span>` : ''}
      <span class="card-foot">
        ${extra > 0 ? `<button type="button" class="more" data-expand>+ ${extra} lignes</button>` : ''}
        <span class="spacer"></span>
        ${pinButton(it)}
        ${actionButtons(it, { done: true })}
      </span>
    </li>`;
  }).join('');
}

async function onItemAction(btn) {
  const id = btn.dataset.id; const act = btn.dataset.act;
  const it = state.box.find((x) => x.id === id) || state.archive.find((x) => x.id === id);
  if (!it || state.busy.has(id + act)) return;
  state.busy.add(id + act);
  try {
    if (act === 'done') { await api(`/api/items/${id}/retrieve`, { method: 'POST' }); }
    else if (act === 'resend') { openResend(it); return; }
    else if (act === 'pin') {
      const r = await api(`/api/items/${id}/pin`, { json: { pinned: !it.pinned } });
      toast(r.pinned ? 'Épinglé : conservé sans limite de durée' : 'Désépinglé'); return;
    }
    else if (act === 'delete') {
      await api(`/api/items/${id}`, { method: 'DELETE' });
      toast('Supprimé de l’archive'); return;
    } else if (!(await runAction(it, act, btn))) return;
    const card = btn.closest('[data-card]');
    if (card && it.forMe && !it.retrievedByMe) setTimeout(() => card.classList.add('leaving'), 700);
  } catch (e) { toast(e.message); }
  finally { setTimeout(() => state.busy.delete(id + act), 800); }
}

// ---------- Rendu : archive partagée ----------
function renderArchive() {
  const cfg = state.config;
  $('#archive-note').textContent = `Tout ce qui a été envoyé, par tous les appareils. Conservé ${cfg.retentionDays} jours ; les fichiers de plus de ${humanSize(cfg.bigFileBytes)} sont supprimés dès que leurs destinataires les ont récupérés.`;
  const q = state.search.trim().toLowerCase();
  const items = state.archive.filter((it) => {
    if (state.filter === 'sent' && !it.sentByMe) return false;
    if (state.filter === 'in' && !it.forMe) return false;
    if (state.filter === 'pinned' && !it.pinned) return false;
    if (!q) return true;
    return [it.text, it.fileName, it.preview?.title, it.sender.name, ...it.targets.map((t) => t.name)].some((s) => s && s.toLowerCase().includes(q));
  });
  const el = $('#archive-list');
  if (!items.length) { el.innerHTML = `<div class="empty">${q ? 'Aucun résultat.' : 'Rien ici pour l\'instant.'}</div>`; return; }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  const groups = [['Aujourd’hui', (t) => t >= t0], ['Hier', (t) => t >= t0 - 864e5], ['Cette semaine', (t) => t >= t0 - 6 * 864e5], ['Plus ancien', () => true]];
  const buckets = groups.map(() => []);
  items.forEach((it) => { buckets[groups.findIndex(([, f]) => f(it.createdAt))].push(it); });
  el.innerHTML = groups.map(([title], gi) => !buckets[gi].length ? '' : `
    <h3 class="group-title">${title}</h3>
    <ul class="group">${buckets[gi].map(archiveRow).join('')}</ul>`).join('');
}
function receiptLine(it) {
  if (it.type === 'file' && it.fileDeleted) return `Fichier supprimé après récupération par ${it.receipts.map((r) => esc(r.name)).join(', ') || 'ses destinataires'}`;
  const got = it.receipts.map((r) => esc(r.id === state.me.id ? 'toi' : r.name));
  return got.length ? `Récupéré par ${got.join(', ')}` : 'Pas encore récupéré';
}
function archiveRow(it) {
  const to = it.toAll ? 'Tous' : it.targets.map((t) => esc(t.id === state.me.id ? 'toi' : t.name)).join(', ');
  const days = Math.ceil((it.expiresAt - Date.now()) / 864e5);
  const text = it.type === 'file' ? `${it.folder ? it.fileName.replace(/\.zip$/i, '') + ' (dossier)' : it.fileName} · ${humanSize(it.fileSize)}` : it.text;
  const mono = it.type === 'text' && looksLikeCode(it.text);
  const gone = it.type === 'file' && it.fileDeleted;
  let actions = pinButton(it) + actionButtons(it);
  if (!gone) actions += `<button type="button" class="act" data-act="resend" data-id="${it.id}" aria-label="Renvoyer" data-tip="Renvoyer">${ICONS.resend}</button>`;
  if (it.sentByMe) actions += `<button type="button" class="act" data-act="delete" data-id="${it.id}" aria-label="Supprimer" data-tip="Supprimer">${ICONS.trash}</button>`;
  return `
    <li class="row ${it.forMe && !it.retrievedByMe ? 'unread' : ''}">
      <span class="meta">
        <span class="dot" style="background:${esc(it.sender.color)}"></span>
        <span class="who">${esc(it.sentByMe ? 'Toi' : it.sender.name)}</span>
        <span class="route">→ ${to}</span><span>· ${ago(it.createdAt)}</span>
        <span class="type-tag">${kindOf(it)}</span>
      </span>
      <span class="row-main">
        <span class="row-text ${mono ? 'mono' : ''} ${gone ? 'gone' : ''}" title="${esc(text)}">${esc(text)}</span>
        <span class="row-actions">${actions}</span>
      </span>
      <span class="row-sub"><span>${receiptLine(it)}</span>${it.pinned ? '<span class="pin-tag">Épinglé</span>' : `<span class="${days <= 3 ? 'soon' : ''}">${days <= 3 ? `Supprimé dans ${Math.max(days, 0)} j` : `Encore ${days} j`}</span>`}</span>
    </li>`;
}

// ---------- Renvoyer ----------
let resendSel = new Set();
function openResend(it) {
  resendSel = new Set();
  const dlg = $('#resend');
  dlg.dataset.item = it.id;
  $('#resend-what').textContent = it.type === 'file' ? it.fileName : (it.text.length > 80 ? it.text.slice(0, 77) + '…' : it.text);
  renderResendTargets();
  dlg.showModal();
}
function renderResendTargets() {
  const list = otherDevices();
  $('#resend-targets').innerHTML = list.map((d, i) => deviceChip(d, resendSel.has(d.id), 99, 'data-resend-toggle')).join('') || '<div class="targets-empty">Aucun autre appareil.</div>';
  $('#resend-hint').textContent = resendSel.size ? `${resendSel.size} sélectionné${resendSel.size > 1 ? 's' : ''}` : 'Aucun sélectionné : tout le monde';
}

// ---------- Envoi ----------
const pendingText = () => $('#compose-text').value;
const hasPending = () => pendingText().trim() !== '' || state.pending.files.length > 0 || state.pending.folders.length > 0;
function renderPending() {
  const folderChips = state.pending.folders.map((d, i) => `
    <span class="chip">${ICONS.folder}<span class="name">${esc(d.name)}</span><span class="size">${d.entries.length} fichier${d.entries.length > 1 ? 's' : ''} · ${humanSize(d.entries.reduce((n, e) => n + e.file.size, 0))}</span>
      <button type="button" data-unfolder="${i}" aria-label="Retirer ${esc(d.name)}">${ICONS.x}</button></span>`).join('');
  $('#attachments').innerHTML = folderChips + state.pending.files.map((f, i) => `
    <span class="chip"><span class="name">${esc(f.name)}</span><span class="size">${humanSize(f.size)}</span>
      <button type="button" data-unattach="${i}" aria-label="Retirer ${esc(f.name)}">${ICONS.x}</button></span>`).join('');
  const ready = hasPending();
  $('#composer').classList.toggle('ready', ready);
  $('#clear-btn').hidden = !ready;
  const t = $('#compose-text');
  t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 240) + 'px';
  t.classList.toggle('plain', !!t.value && !looksLikeCode(t.value));
  renderPip();
}
function attach(files) {
  for (const f of files) if (f && f.size !== undefined) state.pending.files.push(f);
  renderPending();
}
// Un dossier = { name, entries: [{ path: 'dossier/sous/fichier.txt', file }] }
function attachFolder(folder) {
  if (folder.entries.length) state.pending.folders.push(folder);
  renderPending();
}
function clearPending() { $('#compose-text').value = ''; state.pending.files = []; state.pending.folders = []; renderPending(); }
function nudge() {
  const c = $('#compose-box'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  $('#compose-text').focus();
}
function selectedNames() {
  return otherDevices().filter((d) => state.selected.has(d.id)).map((d) => d.name);
}

// Compresse un dossier en .zip (sans recompression : rapide, et l'essentiel transite déjà compressé).
async function zipFolder(folder) {
  const chunks = [];
  await new Promise((resolve, reject) => {
    const zip = new Zip((err, data, final) => { if (err) return reject(err); chunks.push(data); if (final) resolve(); });
    (async () => {
      for (const { path, file } of folder.entries) {
        const entry = new ZipPassThrough(path);
        entry.mtime = file.lastModified || Date.now();
        zip.add(entry);
        const reader = file.stream().getReader();
        let next = await reader.read();
        if (next.done) entry.push(new Uint8Array(0), true);
        while (!next.done) {
          const cur = next.value; next = await reader.read();
          entry.push(cur, next.done);
        }
      }
      zip.end();
    })().catch(reject);
  });
  return new File(chunks, `${folder.name}.zip`, { type: 'application/zip' });
}

function upload(form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    xhr.onload = () => {
      let data = {}; try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.items || []);
      else reject(new Error(data.error || 'Envoi impossible'));
    };
    xhr.onerror = () => reject(new Error('Connexion au serveur perdue'));
    xhr.open('POST', '/api/items');
    xhr.send(form);
  });
}

async function sendPending() {
  if (!hasPending()) { nudge(); return false; }
  const targets = [...state.selected];
  const names = selectedNames();
  const text = pendingText();
  const files = state.pending.files.slice();
  const folders = state.pending.folders.slice();
  const btn = $('#send-btn'); btn.disabled = true;
  const bar = $('#progress-bar');
  const total = files.reduce((n, f) => n + f.size, 0) + folders.reduce((n, d) => n + d.entries.reduce((m, e) => m + e.file.size, 0), 0);
  const showProgress = total > 2e6 || folders.length > 0;
  if (showProgress) { $('#progress').hidden = false; bar.style.width = '0'; }
  const created = [];
  try {
    if (text.trim() || files.length) {
      const form = new FormData();
      form.append('targets', targets.join(','));
      if (text.trim()) form.append('text', text);
      files.forEach((f) => form.append('file', f, f.name));
      created.push(...await upload(form, (l, t) => { bar.style.width = (l / t * 100) + '%'; }));
    }
    if (folders.length) {
      $('#send-label').textContent = 'Compression du dossier…';
      const zips = [];
      for (const d of folders) zips.push(await zipFolder(d));
      $('#send-label').textContent = 'Envoi…';
      const form = new FormData();
      form.append('targets', targets.join(','));
      form.append('folder', '1');
      zips.forEach((z) => form.append('file', z, z.name));
      created.push(...await upload(form, (l, t) => { bar.style.width = (l / t * 100) + '%'; }));
    }
    clearPending();
    toast(names.length ? `Envoyé à ${names.join(', ')}` : 'Envoyé à tous', {
      label: 'Annuler',
      run: async () => {
        await Promise.all(created.map((it) => api(`/api/items/${it.id}`, { method: 'DELETE' }).catch(() => {})));
        $('#compose-text').value = text; state.pending.files = files; state.pending.folders = folders; renderPending();
        toast('Envoi annulé');
      }
    });
    return names.length ? names.join(', ') : 'tous';
  } catch (err) {
    toast(err.message || 'Envoi impossible');
    return false;
  } finally {
    btn.disabled = false; $('#progress').hidden = true; renderTargets();
  }
}

// Décompresse un dossier reçu directement dans un dossier choisi sur cet appareil.
async function extractFolder(it, take) {
  const root = await window.showDirectoryPicker({ id: 'relay-folders', mode: 'readwrite', startIn: 'downloads' });
  toast(`Décompression de ${it.fileName.replace(/\.zip$/i, '')}…`);
  const res = await fetch(fileUrl(it, take ? '?take=1' : ''));
  if (!res.ok) throw new Error('fichier indisponible');
  const dirCache = new Map();
  const getDir = async (parts) => {
    let dir = root; let key = '';
    for (const p of parts) {
      key += '/' + p;
      if (!dirCache.has(key)) dirCache.set(key, await dir.getDirectoryHandle(p, { create: true }));
      dir = dirCache.get(key);
    }
    return dir;
  };
  const writes = [];
  let chain = Promise.resolve();
  const unzip = new Unzip((file) => {
    const parts = file.name.split('/').filter((p) => p && p !== '.' && p !== '..');
    if (file.name.endsWith('/') || !parts.length) { chain = chain.then(() => getDir(parts)); return; }
    const name = parts.pop();
    const pieces = [];
    const done = new Promise((ok, ko) => {
      file.ondata = (err, data, final) => { if (err) return ko(err); pieces.push(data); if (final) ok(); };
    });
    file.start();
    writes.push(chain = chain.then(async () => {
      await done;
      const dir = await getDir(parts);
      const fh = await dir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      for (const p of pieces) await w.write(p);
      await w.close();
    }));
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { unzip.push(new Uint8Array(0), true); break; }
    unzip.push(value);
  }
  await Promise.all(writes);
  toast(`Dossier « ${it.fileName.replace(/\.zip$/i, '')} » enregistré`);
}

// ---------- Glisser-déposer et coller ----------
function setupDrop() {
  let depth = 0;
  const overlay = $('#drop-overlay');
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!prefs.dragDrop || !hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
  window.addEventListener('dragleave', (e) => { if (!prefs.dragDrop || !hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    if (!prefs.dragDrop && !e.target.closest?.('#compose-box')) return;
    handleDrop(e.dataTransfer);
    setView('box');
  });
}
// Gère les dossiers déposés (parcours récursif) aussi bien que les fichiers.
async function handleDrop(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.some((en) => en.isDirectory)) { attach(dt.files); return; }
  const loose = [];
  for (const en of entries) {
    if (en.isFile) loose.push(await new Promise((ok, ko) => en.file(ok, ko)));
    else attachFolder({ name: en.name, entries: await walk(en, en.name) });
  }
  if (loose.length) attach(loose);
}
async function walk(dirEntry, prefix) {
  const out = [];
  const reader = dirEntry.createReader();
  for (;;) {
    const batch = await new Promise((ok, ko) => reader.readEntries(ok, ko));
    if (!batch.length) break;
    for (const en of batch) {
      if (en.isFile) out.push({ path: `${prefix}/${en.name}`, file: await new Promise((ok, ko) => en.file(ok, ko)) });
      else if (en.isDirectory) out.push(...await walk(en, `${prefix}/${en.name}`));
    }
  }
  return out;
}
function folderFromInput(fileList) {
  const groups = new Map();
  for (const f of fileList) {
    const rel = f.webkitRelativePath || f.name;
    const top = rel.split('/')[0];
    if (!groups.has(top)) groups.set(top, []);
    groups.get(top).push({ path: rel, file: f });
  }
  for (const [name, entries] of groups) attachFolder({ name, entries });
}
function nameClipboardFiles(files) {
  return files.map((f, i) => (f.name && f.name !== 'image.png') ? f
    : new File([f], `Capture ${new Date().toLocaleString('fr-FR').replace(/[/:]/g, '-')}${i ? '-' + i : ''}.png`, { type: f.type }));
}
function setupPaste() {
  document.addEventListener('paste', (e) => {
    if (!$('#setup').hidden || document.querySelector('dialog[open]')) return;
    const inCompose = document.activeElement === $('#compose-text');
    if (!inCompose && !prefs.pasteAnywhere) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); attach(nameClipboardFiles(files)); setView('box'); return; }
    if (!inCompose) {
      const text = e.clipboardData?.getData('text');
      if (text) { e.preventDefault(); setView('box'); $('#compose-text').value = text; renderPending(); $('#compose-text').focus(); }
    }
  });
}
async function pasteFromClipboard() {
  try {
    if (navigator.clipboard.read) {
      const items = await navigator.clipboard.read();
      const files = [];
      for (const ci of items) {
        const img = ci.types.find((t) => t.startsWith('image/'));
        if (img) files.push(new File([await ci.getType(img)], 'image.png', { type: img }));
        else if (ci.types.includes('text/plain')) { $('#compose-text').value = await (await ci.getType('text/plain')).text(); }
      }
      if (files.length) attach(nameClipboardFiles(files)); else renderPending();
    } else {
      $('#compose-text').value = await navigator.clipboard.readText(); renderPending();
    }
  } catch { toast('Lecture du presse-papiers refusée'); }
}

// ---------- Clavier ----------
function setupKeys() {
  document.addEventListener('keydown', (e) => {
    if (!$('#setup').hidden || document.querySelector('dialog[open]')) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendPending(); return; }
    if (!prefs.shortcuts) return;
    const inField = ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName);
    if (e.key === 'Escape' && hasPending()) { clearPending(); document.activeElement?.blur(); return; }
    if (inField || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key) && state.view === 'box') {
      const d = otherDevices()[parseInt(e.key, 10) - 1];
      if (d) { e.preventDefault(); toggleTarget(d.id); }
      return;
    }
    if (e.key === 'Enter' && state.view === 'box' && state.box.length && !e.target.closest?.('button, a')) {
      e.preventDefault();
      const btn = document.querySelector(`[data-card="${state.box[0].id}"] .primary-act`) || document.querySelector(`[data-card="${state.box[0].id}"] .act`);
      if (btn) onItemAction(btn);
    }
  });
}

// ---------- Profil / premier lancement ----------
function kindButtons(selected) {
  return state.config.kinds.map((k) => `
    <button type="button" class="kind" data-kind="${k}" aria-pressed="${k === selected}">${ICONS[k]}<span>${KIND_LABEL[k]}</span></button>`).join('');
}
function colorButtons(selected) {
  return state.config.colors.map((c) => `
    <button type="button" class="swatch" data-color="${c}" style="background:${c}" aria-pressed="${c === selected}" aria-label="Couleur ${c}"></button>`).join('');
}
function bindPickers(root) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]') || e.target.closest('[data-color]');
    if (!b) return;
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
}
const picked = (root, attr) => root.querySelector(`[${attr}][aria-pressed="true"]`)?.getAttribute(attr);
const ua = navigator.userAgent;
const isAndroid = /Android/i.test(ua);
const isIOS = /iPhone|iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|Android/i.test(ua);
const isFirefox = /Firefox/i.test(ua);
const isDesktop = !isAndroid && !isIOS;
function guessKind() {
  if (isAndroid || /iPhone/i.test(ua)) return 'phone';
  if (/iPad/i.test(ua)) return 'tablet';
  if (/Linux/i.test(ua)) return 'server';
  if (/Windows/i.test(ua)) return 'desktop';
  return 'laptop';
}
function guessName() {
  if (/Pixel/i.test(ua)) return 'Pixel';
  if (isAndroid) return 'Android';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'PC';
  if (/Linux/i.test(ua)) return 'Debian';
  return '';
}
function showSetup() {
  $('#app').hidden = true; $('#setup').hidden = false;
  $('#setup-name').value = guessName();
  $('#setup-kinds').innerHTML = kindButtons(guessKind());
  $('#setup-colors').innerHTML = colorButtons(state.config.colors[0]);
  $('#setup-name').focus();
}
function openSettings() {
  $('#set-name').value = state.me.name;
  $('#set-kinds').innerHTML = kindButtons(state.me.kind);
  $('#set-colors').innerHTML = colorButtons(state.me.color);
  $('#settings').showModal();
  renderAccess();
  renderStorage();
}

// ---------- Notifications push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function pushSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function enablePush() {
  if (!pushSupported()) { toast('Notifications indisponibles ici (HTTPS requis).'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Notifications refusées'); updateNotifBanner(); return; }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(state.config.vapidPublicKey) });
  await api('/api/push', { json: { subscription: sub.toJSON() } });
  toast('Notifications activées');
  updateNotifBanner();
}
async function disablePush() {
  const sub = await pushSubscription();
  if (sub) { await api('/api/push', { method: 'DELETE', json: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
  toast('Notifications coupées sur cet appareil');
}
function updateNotifBanner() {
  const banner = $('#notif-banner');
  banner.hidden = !pushSupported() || Notification.permission !== 'default' || localStorage.getItem('relay.notifDismissed') === '1';
}

// ---------- Accessibilité : tout ce que cet appareil sait faire ----------
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;
const pipSupported = () => 'documentPictureInPicture' in window && isDesktop;

function installHelp() {
  if (isIOS) return 'Safari : bouton Partager → « Sur l’écran d’accueil ».';
  if (isSafari) return 'Safari : menu Fichier → « Ajouter au Dock ».';
  if (isFirefox) return 'Firefox ne sait pas installer d’appli web : ouvre Relay dans Chrome ou Edge.';
  if (isAndroid) return 'Chrome : menu ⋮ → « Installer l’appli ».';
  return 'Chrome ou Edge : icône d’installation à droite de la barre d’adresse, ou menu ⋮ → « Installer Relay ».';
}

async function accessRows() {
  const secure = window.isSecureContext;
  const installed = isInstalled();
  const sub = pushSupported() ? await pushSubscription().catch(() => null) : null;
  let clipRead = 'unknown';
  try { clipRead = (await navigator.permissions.query({ name: 'clipboard-read' })).state; } catch { /* non supporté */ }

  const rows = [];
  rows.push({
    title: 'Connexion sécurisée (HTTPS)',
    desc: secure ? 'Requise par le presse-papiers, l’installation et les notifications.' : 'Relay n’est pas ouvert en HTTPS : la plupart des options ci-dessous sont bloquées. Passe par l’adresse servie par Caddy.',
    status: secure ? ['on', 'Active'] : ['off', 'Absente']
  });
  rows.push({
    title: 'Application installée',
    desc: installed ? 'Relay tourne dans sa propre fenêtre, avec son icône.' : state.installPrompt ? 'Une icône dans le Dock, la barre des tâches ou l’écran d’accueil, et une fenêtre à part.' : installHelp(),
    status: installed ? ['on', 'Installée'] : ['off', 'Non installée'],
    control: !installed && state.installPrompt ? { type: 'button', label: 'Installer', run: installApp } : null,
    note: installed && isDesktop ? 'Pour la désinstaller : menu ⋮ de la fenêtre Relay → « Désinstaller ».' : null
  });
  rows.push({
    title: 'Menu « Partager » d’Android',
    desc: isAndroid ? 'Dans n’importe quelle appli : Partager → Relay. Ça part aussitôt vers les machines cochées dans Relay, ou à tous.' : 'Disponible uniquement sur Android.',
    status: !isAndroid ? ['na', 'Non disponible'] : installed ? ['on', 'Actif'] : ['off', 'Installe l’appli d’abord'],
    control: isAndroid && !installed && state.installPrompt ? { type: 'button', label: 'Installer', run: installApp } : null
  });
  if (isDesktop) {
    const os = desktopOs();
    const label = { macos: 'Finder', windows: 'Explorateur', linux: 'gestionnaire de fichiers' }[os];
    rows.push({
      title: 'Clic droit « Passer le Relay »',
      desc: `Dans le ${label} : clic droit sur un fichier ou un dossier → Passer le Relay. L’envoi part vers les machines cochées dans Relay, ou à tous.${os === 'macos' ? ' Marche aussi sur du texte sélectionné.' : ''}`,
      status: localStorage.getItem('relay.contextMenu') === os ? ['on', 'Script téléchargé'] : ['off', 'À installer'],
      control: { type: 'button', label: 'Installer', run: () => installContextMenu(os) },
      note: INSTALL_CMD[os],
      others: Object.keys(INSTALL_CMD).filter((o) => o !== os)
    });
  }
  rows.push({
    title: 'Dossiers décompressés à la réception',
    desc: 'showDirectoryPicker' in window ? 'Un dossier reçu est recréé tel quel dans le dossier de ton choix.' : 'Ce navigateur ne sait pas écrire un dossier : les dossiers arrivent en .zip. Chrome ou Edge sur ordinateur le permettent.',
    status: 'showDirectoryPicker' in window ? ['on', 'Disponible'] : ['na', 'En .zip']
  });
  const notifOn = !!sub && Notification.permission === 'granted';
  rows.push({
    title: 'Notifications',
    desc: !pushSupported() ? (isIOS && !installed ? 'Sur iPhone, installe d’abord l’appli sur l’écran d’accueil.' : 'Indisponibles sur ce navigateur ou sans HTTPS.')
      : Notification.permission === 'denied' ? 'Bloquées dans les réglages du navigateur pour ce site. Réautorise-les là, puis reviens ici.'
      : 'Une alerte quand quelque chose arrive pour cet appareil et que Relay est fermé.',
    status: !pushSupported() ? ['na', 'Non disponible'] : Notification.permission === 'denied' ? ['off', 'Bloquées'] : notifOn ? ['on', 'Activées'] : ['off', 'Désactivées'],
    control: pushSupported() && Notification.permission !== 'denied' ? { type: 'switch', on: notifOn, run: (v) => (v ? enablePush() : disablePush()) } : null,
    extra: notifOn ? { label: 'Tester', run: () => api('/api/push/test', { method: 'POST' }).then(() => toast('Notification de test envoyée')).catch((e) => toast(e.message)) } : null
  });
  rows.push({
    title: 'Pastille sur l’icône',
    desc: 'Le nombre d’éléments en attente s’affiche sur l’icône de l’appli.',
    status: 'setAppBadge' in navigator ? (prefs.badge ? ['on', 'Activée'] : ['off', 'Désactivée']) : ['na', 'Non disponible'],
    control: 'setAppBadge' in navigator ? { type: 'switch', on: prefs.badge, run: (v) => { prefs.badge = v; savePrefs(); updateBadge(); } } : null,
    note: 'setAppBadge' in navigator && !installed ? 'Visible une fois l’appli installée.' : null
  });
  rows.push({
    title: 'Son à la réception',
    desc: 'Un petit son quand un élément arrive pendant que Relay est ouvert.',
    status: prefs.sound ? ['on', 'Activé'] : ['off', 'Désactivé'],
    control: { type: 'switch', on: prefs.sound, run: (v) => { prefs.sound = v; savePrefs(); if (v) chime(); } }
  });
  rows.push({
    title: 'Lecture du presse-papiers',
    desc: 'Affiche un bouton « Coller » pour envoyer ce que tu as copié en un geste (pratique sur téléphone). La copie depuis Relay marche sans cette autorisation.',
    status: !secure ? ['na', 'HTTPS requis'] : clipRead === 'granted' ? ['on', 'Autorisée'] : clipRead === 'denied' ? ['off', 'Bloquée'] : ['off', 'À autoriser'],
    control: secure && clipRead !== 'granted' && clipRead !== 'denied' && navigator.clipboard?.readText ? { type: 'button', label: 'Autoriser', run: () => navigator.clipboard.readText().then(() => { toast('Presse-papiers autorisé'); updatePasteBtn(); }).catch(() => toast('Refusé')) } : null
  });
  rows.push({
    title: 'Coller n’importe où',
    desc: `${isMac ? '⌘V' : 'Ctrl+V'} dans la fenêtre prépare l’envoi, même sans cliquer dans la zone de texte.`,
    status: prefs.pasteAnywhere ? ['on', 'Activé'] : ['off', 'Désactivé'],
    control: { type: 'switch', on: prefs.pasteAnywhere, run: (v) => { prefs.pasteAnywhere = v; savePrefs(); } }
  });
  if (isDesktop) {
    rows.push({
      title: 'Déposer sur toute la fenêtre',
      desc: 'Glisse un fichier n’importe où sur Relay pour le préparer. Désactivé, seule la zone d’envoi l’accepte.',
      status: prefs.dragDrop ? ['on', 'Activé'] : ['off', 'Désactivé'],
      control: { type: 'switch', on: prefs.dragDrop, run: (v) => { prefs.dragDrop = v; savePrefs(); } }
    });
    rows.push({
      title: 'Raccourcis clavier',
      desc: `${isMac ? '⌘↵' : 'Ctrl+Entrée'} envoie · 1 à 9 sélectionne un appareil · Entrée récupère le premier élément · Échap vide la zone.`,
      status: prefs.shortcuts ? ['on', 'Activés'] : ['off', 'Désactivés'],
      control: { type: 'switch', on: prefs.shortcuts, run: (v) => { prefs.shortcuts = v; savePrefs(); } }
    });
  }
  rows.push({
    title: 'Fenêtre épinglée',
    desc: pipSupported() ? 'Une mini fenêtre de dépôt qui reste au-dessus de toutes les autres. Affiche le bouton punaise dans la barre du haut.' : 'Disponible avec Chrome ou Edge sur ordinateur.',
    status: !pipSupported() ? ['na', 'Non disponible'] : prefs.showPin ? ['on', 'Bouton affiché'] : ['off', 'Bouton masqué'],
    control: pipSupported() ? { type: 'switch', on: prefs.showPin, run: (v) => { prefs.showPin = v; savePrefs(); updatePinBtn(); } } : null,
    extra: pipSupported() ? { label: 'Ouvrir', run: () => openPip().catch(() => toast('Fenêtre épinglée indisponible')) } : null
  });
  if (isDesktop) {
    rows.push({
      title: 'Lancer au démarrage',
      desc: installed ? 'Chrome : menu ⋮ de la fenêtre Relay → « Lancer l’appli à la connexion » (Mac et Windows).' : 'Installe d’abord l’appli, puis active l’option dans le menu de sa fenêtre.',
      status: ['na', 'Réglage du navigateur']
    });
  }
  rows.push({
    title: 'Temps réel',
    desc: 'La boîte et l’archive se mettent à jour instantanément.',
    status: state.connected ? ['on', 'Connecté'] : ['off', 'Reconnexion…']
  });
  return rows;
}

async function renderAccess() {
  const list = $('#access-list');
  const rows = await accessRows();
  list.innerHTML = rows.map((r, i) => `
    <li class="access-row">
      <div class="access-text">
        <div class="access-title">${esc(r.title)} <span class="status ${r.status[0]}">${esc(r.status[1])}</span></div>
        <div class="muted small">${esc(r.desc)}</div>
        ${r.note ? `<div class="muted small">${esc(r.note)}</div>` : ''}
        ${r.others ? `<div class="muted small">Mauvais système détecté ? ${r.others.map((o) => `<a href="#" data-os="${o}">${OS_LABEL[o]}</a>`).join(' · ')}</div>` : ''}
      </div>
      <div class="access-ctrl">
        ${r.extra ? `<button type="button" class="secondary small-btn" data-extra="${i}">${esc(r.extra.label)}</button>` : ''}
        ${r.control?.type === 'button' ? `<button type="button" class="primary small-btn" data-ctrl="${i}">${esc(r.control.label)}</button>` : ''}
        ${r.control?.type === 'switch' ? `<button type="button" class="switch" role="switch" aria-checked="${r.control.on}" aria-label="${esc(r.title)}" data-ctrl="${i}"><span></span></button>` : ''}
      </div>
    </li>`).join('');
  list.onclick = async (e) => {
    const osLink = e.target.closest('[data-os]');
    if (osLink) { e.preventDefault(); installContextMenu(osLink.dataset.os); return; }
    const c = e.target.closest('[data-ctrl]'); const x = e.target.closest('[data-extra]');
    const row = rows[(c || x)?.dataset.ctrl ?? (c || x)?.dataset.extra];
    if (!row) return;
    try {
      if (x) await row.extra.run();
      else if (row.control.type === 'switch') await row.control.run(c.getAttribute('aria-checked') !== 'true');
      else await row.control.run();
    } catch (err) { toast(err.message || 'Action impossible'); }
    renderAccess();
  };
}

const OS_LABEL = { macos: 'macOS', windows: 'Windows', linux: 'Linux' };
const INSTALL_CMD = {
  macos: 'Puis, dans le Terminal : bash ~/Downloads/install-relay-macos.sh',
  windows: 'Puis, dans PowerShell : powershell -ExecutionPolicy Bypass -File "$HOME\\Downloads\\install-relay-windows.ps1"',
  linux: 'Puis, dans un terminal : bash ~/Téléchargements/install-relay-linux.sh (ou ~/Downloads)'
};
function desktopOs() {
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|Mac OS/i.test(ua)) return 'macos';
  return 'linux';
}
function installContextMenu(os) {
  download(`/api/integrations/${os}`);
  if (os === desktopOs()) localStorage.setItem('relay.contextMenu', os);
  toast(`Script téléchargé. ${INSTALL_CMD[os]}`, null, 12000);
}
async function installApp() {
  if (!state.installPrompt) { toast(installHelp()); return; }
  state.installPrompt.prompt();
  const { outcome } = await state.installPrompt.userChoice;
  state.installPrompt = null;
  if (outcome === 'accepted') toast('Relay est installé');
}
function updatePinBtn() { $('#pin-btn').hidden = !(pipSupported() && prefs.showPin); }
async function updatePasteBtn() {
  let show = false;
  try { show = window.isSecureContext && !!navigator.clipboard?.readText && (isAndroid || isIOS || (await navigator.permissions.query({ name: 'clipboard-read' })).state === 'granted'); } catch { show = window.isSecureContext && !!navigator.clipboard?.readText && (isAndroid || isIOS); }
  $('#paste-btn').hidden = !show;
}

// ---------- Fenêtre épinglée (Document Picture-in-Picture) ----------
async function openPip() {
  if (state.pip) { state.pip.focus(); return; }
  const w = await window.documentPictureInPicture.requestWindow({ width: 300, height: 340 });
  const link = w.document.createElement('link'); link.rel = 'stylesheet'; link.href = '/app.css';
  w.document.head.appendChild(link);
  w.document.title = 'Relay';
  const root = w.document.createElement('div'); root.className = 'pip'; root.id = 'pip';
  w.document.body.appendChild(root);
  state.pip = w; state.pipSent = null;
  w.addEventListener('pagehide', () => { state.pip = null; });
  w.document.addEventListener('dragover', (e) => { e.preventDefault(); root.querySelector('.pip-drop')?.classList.add('over'); });
  w.document.addEventListener('dragleave', () => root.querySelector('.pip-drop')?.classList.remove('over'));
  w.document.addEventListener('drop', (e) => { e.preventDefault(); attach(e.dataTransfer.files); });
  w.document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) attach(nameClipboardFiles(files));
    else { const t = e.clipboardData?.getData('text'); if (t) { $('#compose-text').value = t; renderPending(); } }
  });
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-pip-toggle]');
    if (t) { toggleTarget(t.dataset.pipToggle); return; }
    if (e.target.closest('[data-pip-send]')) {
      const who = await sendPending();
      if (who) { state.pipSent = who; renderPip(); setTimeout(() => { state.pipSent = null; renderPip(); }, 1800); }
      return;
    }
    if (e.target.closest('[data-pip-last]') && state.box[0]) {
      const it = state.box[0];
      try {
        if (it.type === 'text' || it.type === 'link') await w.navigator.clipboard.writeText(it.text.replace(/\n+$/, ''));
        else { window.focus(); download(fileUrl(it, '?take=1')); return; }
        await api(`/api/items/${it.id}/retrieve`, { method: 'POST' });
      } catch { /* rien */ }
    }
  });
  renderPip();
}
function renderPip() {
  if (!state.pip) return;
  const root = state.pip.document.getElementById('pip');
  if (!root) return;
  const ready = hasPending();
  const nFiles = state.pending.files.length;
  const what = nFiles ? (nFiles === 1 ? state.pending.files[0].name : `${nFiles} fichiers`) : pendingText().trim().slice(0, 40);
  const zone = state.pipSent
    ? `<div class="pip-drop sent">${ICONS.check}<span>Envoyé à ${esc(state.pipSent)}</span></div>`
    : ready ? `<div class="pip-drop ready"><span class="sub-strong">${esc(what)}</span></div>`
    : `<div class="pip-drop">${ICONS.upload}<span>Dépose ici</span><span class="sub">ou colle avec ${isMac ? '⌘V' : 'Ctrl+V'}</span></div>`;
  const names = selectedNames();
  const targets = otherDevices().map((d) => `
    <button type="button" class="pip-target" data-pip-toggle="${esc(d.id)}" aria-pressed="${state.selected.has(d.id)}" aria-label="${esc(d.name)}">
      <span class="ring" style="--c:${esc(d.color)}">${esc(d.name.slice(0, 1).toUpperCase())}</span><span class="label">${esc(d.name)}</span>
    </button>`).join('');
  const last = state.box[0];
  root.innerHTML = `${zone}
    <button type="button" class="send-btn pip-send" data-pip-send ${ready ? '' : 'disabled'}>${ICONS.resend}<span>${names.length ? 'Envoyer à ' + esc(names.join(', ')) : 'Envoyer à tous'}</span></button>
    <div class="pip-targets">${targets}</div>
    <button type="button" class="pip-last" data-pip-last ${last ? '' : 'disabled'}>
      <span class="count">${state.box.length || ''}</span>
      <span class="label">${last ? `De ${esc(last.sender.name)} · ${esc(last.fileName || last.text)}` : 'Rien en attente'}</span>
      ${last ? `<span class="go">${last.type === 'file' ? 'Télécharger' : 'Copier'}</span>` : ''}
    </button>`;
}

// ---------- Partage Android (envoi direct par le service worker) ----------
async function restoreStash(cache) {
  const files = [];
  for (const req of await cache.keys()) {
    if (req.url.endsWith('/status')) continue;
    const res = await cache.match(req);
    if (req.url.endsWith('/text')) $('#compose-text').value = await res.text();
    else files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('x-name') || 'fichier'), { type: res.headers.get('content-type') || '' }));
    await cache.delete(req);
  }
  attach(files);
}
async function loadShared() {
  const cache = await caches.open('relay-share');
  const show = async (st) => {
    if (!st) return;
    if (st.state === 'sending') toast(`Passage du Relay… (${st.n} élément${st.n > 1 ? 's' : ''})`);
    if (st.state === 'sent') { toast(`Relay passé ✓ ${selectedNames().length ? 'à ' + selectedNames().join(', ') : 'à tous'}`); await cache.delete('/shared/status'); }
    if (st.state === 'failed') {
      await cache.delete('/shared/status');
      await restoreStash(cache);
      toast(`Envoi impossible (${st.error || 'erreur'}) : vérifie puis appuie sur Envoyer`);
    }
  };
  const bc = new BroadcastChannel('relay-share');
  bc.onmessage = (e) => show(e.data);
  const res = await cache.match('/shared/status');
  if (res) await show(await res.json());
}

// ---------- Actions demandées depuis une notification ----------
async function handleRelayAction(p) {
  const id = p.copy || p.download || p.focus;
  if (!id) return;
  setView('box');
  await refresh().catch(() => {});
  const it = state.box.find((x) => x.id === id) || state.archive.find((x) => x.id === id);
  if (!it) { toast('Cet élément n’est plus disponible'); return; }
  const card = document.querySelector(`[data-card="${id}"]`);
  card?.scrollIntoView({ block: 'center' });
  card?.classList.add('highlight');
  setTimeout(() => card?.classList.remove('highlight'), 2500);
  if (p.copy) {
    const btn = card?.querySelector('[data-act="copy"]');
    if (await runAction(it, 'copy', btn).catch(() => false)) toast('Copié ✓');
    else toast('Touche l’icône Copier pour finir');
  } else if (p.download) {
    const act = it.folder && 'showDirectoryPicker' in window ? 'download' : 'download';
    runAction(it, act, card?.querySelector(`[data-act="${act}"]`));
  }
}

// ---------- Résumé à l'ouverture ----------
function showSummary() {
  const since = parseInt(localStorage.getItem('relay.lastVisit') || '0', 10);
  const fresh = state.box.filter((it) => it.createdAt > since);
  if (!since || !fresh.length) return;
  const bySender = new Map();
  for (const it of fresh) {
    const k = it.sender.name;
    if (!bySender.has(k)) bySender.set(k, { color: it.sender.color, kinds: new Map() });
    const kinds = bySender.get(k).kinds; const kind = kindOf(it).toLowerCase();
    kinds.set(kind, (kinds.get(kind) || 0) + 1);
  }
  const plural = (k, n) => n > 1 ? ({ commande: 'commandes', texte: 'textes', lien: 'liens', image: 'images', fichier: 'fichiers', dossier: 'dossiers' }[k] || k) : k;
  const lines = [...bySender].map(([name, v]) => `<li><span class="dot" style="background:${esc(v.color)}"></span><strong>${esc(name)}</strong> : ${[...v.kinds].map(([k, n]) => `${n} ${plural(k, n)}`).join(', ')}</li>`).join('');
  const files = fresh.filter((it) => it.type === 'file' && !it.fileDeleted);
  $('#summary').innerHTML = `
    <div class="summary">
      <div class="summary-head">
        <strong>Pendant ton absence : ${fresh.length} élément${fresh.length > 1 ? 's' : ''}</strong>
        <button type="button" class="icon-btn" data-summary="close" aria-label="Fermer le résumé">${ICONS.x}</button>
      </div>
      <ul>${lines}</ul>
      <div class="summary-actions">
        ${files.length ? `<button type="button" class="secondary small-btn" data-summary="download">Tout télécharger (${files.length})</button>` : ''}
        <button type="button" class="secondary small-btn" data-summary="done">Tout marquer comme récupéré</button>
      </div>
    </div>`;
  $('#summary').onclick = async (e) => {
    const b = e.target.closest('[data-summary]'); if (!b) return;
    if (b.dataset.summary === 'download') {
      for (const it of files) { download(fileUrl(it, '?take=1')); await new Promise((r) => setTimeout(r, 400)); }
    }
    if (b.dataset.summary === 'done') {
      await Promise.all(fresh.map((it) => api(`/api/items/${it.id}/retrieve`, { method: 'POST' }).catch(() => {})));
      toast('Tout est marqué comme récupéré');
    }
    $('#summary').innerHTML = '';
  };
}
const markVisit = () => localStorage.setItem('relay.lastVisit', String(Date.now()));

// ---------- Notes partagées ----------
async function loadNotes() {
  const d = await api('/api/notes');
  state.notes = d.notes; state.notesLoaded = true;
  renderNotes();
}
function renderNotes() {
  const list = $('#notes-list');
  if (!state.notes.length) {
    list.innerHTML = `<div class="empty">${ICONS.note}<br>Aucune note pour l’instant.<br>Liste de courses, codes Wi-Fi invités, IP utiles…</div>`;
    return;
  }
  const active = document.activeElement?.closest?.('[data-note]')?.dataset.note;
  // On ne réécrit pas la note en cours d'édition : seules les autres se mettent à jour.
  const existing = new Map([...list.querySelectorAll('[data-note]')].map((el) => [el.dataset.note, el]));
  list.querySelector('.empty')?.remove();
  const ordered = state.notes.map((n) => {
    if (n.id === active && existing.has(n.id)) return existing.get(n.id);
    const el = document.createElement('article');
    el.className = 'note'; el.dataset.note = n.id;
    el.innerHTML = `
      <input class="note-title" value="${esc(n.title)}" placeholder="Titre" aria-label="Titre de la note" maxlength="200">
      <textarea class="note-body" placeholder="Écris ici…" aria-label="Contenu de la note" spellcheck="false">${esc(n.body)}</textarea>
      <div class="note-foot">
        <span class="muted small" data-note-meta>${n.updatedBy ? `${esc(n.updatedBy.name)} · ` : ''}${ago(n.updatedAt)}</span>
        <span class="spacer"></span>
        <button type="button" class="act" data-note-act="copy" aria-label="Copier le contenu" data-tip="Copier le contenu">${ICONS.copy}</button>
        <button type="button" class="act" data-note-act="delete" aria-label="Supprimer la note" data-tip="Supprimer la note">${ICONS.trash}</button>
      </div>`;
    autosize(el.querySelector('textarea'));
    return el;
  });
  list.replaceChildren(...ordered);
  ordered.forEach((el) => autosize(el.querySelector('textarea')));
}
function autosize(t) { requestAnimationFrame(() => { t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight, 90) + 'px'; }); }
const noteTimers = new Map();
function saveNoteSoon(el) {
  const id = el.dataset.note;
  clearTimeout(noteTimers.get(id));
  el.querySelector('[data-note-meta]').textContent = 'Enregistrement…';
  noteTimers.set(id, setTimeout(async () => {
    const title = el.querySelector('.note-title').value; const body = el.querySelector('.note-body').value;
    try {
      await api(`/api/notes/${id}`, { method: 'PUT', json: { title, body } });
      const n = state.notes.find((x) => x.id === id); if (n) { n.title = title; n.body = body; n.updatedAt = Date.now(); n.updatedBy = state.me; }
      el.querySelector('[data-note-meta]').textContent = 'Enregistré';
    } catch { el.querySelector('[data-note-meta]').textContent = 'Échec de l’enregistrement'; }
  }, 600));
}
function bindNotes() {
  $('#note-new').onclick = async () => {
    const r = await api('/api/notes', { json: { title: '', body: '' } });
    await loadNotes();
    document.querySelector(`[data-note="${r.id}"] .note-title`)?.focus();
  };
  const list = $('#notes-list');
  list.addEventListener('input', (e) => {
    const el = e.target.closest('[data-note]'); if (!el) return;
    if (e.target.classList.contains('note-body')) autosize(e.target);
    saveNoteSoon(el);
  });
  list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-note-act]'); if (!b) return;
    const el = b.closest('[data-note]');
    if (b.dataset.noteAct === 'copy') { await copyText(el.querySelector('.note-body').value); b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1000); }
    if (b.dataset.noteAct === 'delete' && confirm('Supprimer cette note pour tous les appareils ?')) {
      await api(`/api/notes/${el.dataset.note}`, { method: 'DELETE' });
      await loadNotes();
    }
  });
}

// ---------- Stockage ----------
async function renderStorage() {
  const el = $('#storage');
  try {
    const s = await api('/api/storage');
    const pct = s.disk ? Math.min(100, (s.bytes / s.disk.total) * 100) : 0;
    el.innerHTML = `
      <div class="storage-line"><strong>${humanSize(s.bytes)}</strong> utilisés par Relay · ${s.files} fichier${s.files > 1 ? 's' : ''} · ${s.items} élément${s.items > 1 ? 's' : ''} dont ${s.pinned} épinglé${s.pinned > 1 ? 's' : ''}</div>
      ${s.disk ? `<div class="meter" role="img" aria-label="Espace disque"><span style="width:${Math.max(pct, 0.5)}%"></span></div>
      <div class="muted small">${humanSize(s.disk.free)} libres sur ${humanSize(s.disk.total)} sur le serveur</div>` : ''}
      <div class="storage-actions">
        <button type="button" class="secondary small-btn" data-purge="retrieved" ${s.retrievableByAll ? '' : 'disabled'}>Supprimer ce que tout le monde a récupéré (${s.retrievableByAll})</button>
        <button type="button" class="secondary small-btn" data-purge="files" ${s.files ? '' : 'disabled'}>Supprimer tous les fichiers</button>
        <button type="button" class="danger small-btn" data-purge="all" ${s.items - s.pinned ? '' : 'disabled'}>Tout vider</button>
      </div>
      <div class="muted small">Les éléments épinglés sont toujours conservés.</div>`;
    el.onclick = async (e) => {
      const b = e.target.closest('[data-purge]'); if (!b) return;
      const msg = { retrieved: 'Supprimer les éléments déjà récupérés par tous leurs destinataires ?', files: 'Supprimer tous les fichiers non épinglés, pour tous les appareils ?', all: 'Vider toute l’archive (sauf les épinglés) pour tous les appareils ?' }[b.dataset.purge];
      if (!confirm(msg)) return;
      const r = await api('/api/storage/purge', { json: { mode: b.dataset.purge } });
      toast(`${r.deleted} élément${r.deleted > 1 ? 's' : ''} supprimé${r.deleted > 1 ? 's' : ''}`);
      renderStorage();
    };
  } catch { el.innerHTML = '<div class="muted small">Informations indisponibles.</div>'; }
}

// ---------- Temps réel ----------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('change', () => refresh().catch(() => {}));
  es.addEventListener('devices', () => loadDevices().catch(() => {}));
  es.addEventListener('notes', (e) => {
    let by = null; try { by = JSON.parse(e.data).by; } catch {}
    if (state.notesLoaded && by !== state.me?.id) loadNotes().catch(() => {});
  });
  es.onopen = () => { state.connected = true; refresh().catch(() => {}); loadDevices().catch(() => {}); };
  es.onerror = () => { state.connected = false; };
}

// ---------- Démarrage ----------
async function startApp(defaultTargets) {
  $('#setup').hidden = true; $('#app').hidden = false;
  if (Array.isArray(defaultTargets)) { state.selected = new Set(defaultTargets); saveSelected(); }
  setView('box');
  await loadDevices();
  await refresh();
  updateNotifBanner(); updatePinBtn(); updatePasteBtn();
  connectEvents();
  const params = Object.fromEntries(new URLSearchParams(location.search));
  if (location.search) history.replaceState(null, '', '/');
  if (params.shared) loadShared().catch(() => {});
  else if (params.from === 'notif') handleRelayAction(params);
  else showSummary();
  markVisit();
  document.addEventListener('visibilitychange', () => { if (document.hidden) markVisit(); });
  window.addEventListener('pagehide', markVisit);
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.relayAction) handleRelayAction(e.data.relayAction); });
  setInterval(() => { if (state.view === 'box') renderBox(); else renderArchive(); }, 60000);
}

function bindUi() {
  $('#tab-box').onclick = () => setView('box');
  $('#tab-archive').onclick = () => setView('archive');
  $('#tab-notes').onclick = () => setView('notes');
  bindNotes();
  $('#folder-input').addEventListener('change', (e) => { folderFromInput(e.target.files); e.target.value = ''; });
  $('#folder-tool').hidden = !('webkitdirectory' in document.createElement('input')) || isAndroid || isIOS;
  $('#me-btn').onclick = openSettings;
  $('#settings-close').onclick = () => $('#settings').close();
  $('#pin-btn').onclick = () => openPip().catch(() => toast('Fenêtre épinglée indisponible'));
  $('#notif-enable').onclick = () => enablePush().catch((e) => toast(e.message));
  $('#notif-close').onclick = () => { localStorage.setItem('relay.notifDismissed', '1'); updateNotifBanner(); };
  $('#compose-text').addEventListener('input', renderPending);
  $('#file-input').addEventListener('change', (e) => { attach(e.target.files); e.target.value = ''; });
  $('#paste-btn').onclick = pasteFromClipboard;
  $('#clear-btn').onclick = clearPending;
  $('#composer').addEventListener('submit', (e) => { e.preventDefault(); sendPending(); });
  $('#compose-box').addEventListener('dragover', (e) => e.preventDefault());
  $('#compose-box').addEventListener('drop', (e) => { if (!prefs.dragDrop) { e.preventDefault(); e.stopPropagation(); handleDrop(e.dataTransfer); } });
  $('#targets').addEventListener('click', (e) => { const b = e.target.closest('[data-toggle]'); if (b) toggleTarget(b.dataset.toggle); });
  $('#attachments').addEventListener('click', (e) => {
    const f = e.target.closest('[data-unfolder]');
    if (f) { state.pending.folders.splice(parseInt(f.dataset.unfolder, 10), 1); renderPending(); return; }
    const b = e.target.closest('[data-unattach]'); if (!b) return;
    state.pending.files.splice(parseInt(b.dataset.unattach, 10), 1); renderPending();
  });
  const onActs = (e) => {
    const more = e.target.closest('[data-expand]');
    if (more) { more.closest('.card').querySelector('.code')?.classList.add('expanded'); more.remove(); return; }
    const b = e.target.closest('[data-act]'); if (b) onItemAction(b);
  };
  $('#box-list').addEventListener('click', onActs);
  $('#archive-list').addEventListener('click', onActs);
  $('#box-list').addEventListener('click', (e) => {
    // un clic sur un lien de la boîte compte comme une récupération
    const a = e.target.closest('a.link'); if (!a) return;
    const id = a.closest('[data-card]')?.dataset.card;
    if (id) api(`/api/items/${id}/retrieve`, { method: 'POST' }).catch(() => {});
  });
  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-selected', x === b));
    renderArchive();
  }));
  $('#archive-search').addEventListener('input', (e) => { state.search = e.target.value; renderArchive(); });
  $('#resend-targets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-resend-toggle]'); if (!b) return;
    const id = b.dataset.resendToggle;
    if (resendSel.has(id)) resendSel.delete(id); else resendSel.add(id);
    renderResendTargets();
  });
  $('#resend-go').onclick = async () => {
    const dlg = $('#resend');
    try {
      await api(`/api/items/${dlg.dataset.item}/resend`, { json: { targets: [...resendSel] } });
      dlg.close();
      const names = otherDevices().filter((d) => resendSel.has(d.id)).map((d) => d.name);
      toast(names.length ? `Renvoyé à ${names.join(', ')}` : 'Renvoyé à tous');
    } catch (err) { toast(err.message); }
  };
  bindPickers($('#setup-form')); bindPickers($('#settings-form'));
  $('#setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const root = $('#setup-form');
    try {
      const d = await api('/api/devices', { json: { name: $('#setup-name').value, kind: picked(root, 'data-kind'), color: picked(root, 'data-color') } });
      state.me = d.device;
      await startApp();
    } catch (err) { toast(err.message); }
  });
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const root = $('#settings-form');
    try {
      const d = await api('/api/me', { method: 'PATCH', json: { name: $('#set-name').value, kind: picked(root, 'data-kind'), color: picked(root, 'data-color') } });
      state.me = d.device; toast('Profil enregistré'); loadDevices(); refresh();
    } catch (err) { toast(err.message); }
  });
  $('#set-forget').onclick = async () => {
    if (!confirm('Oublier cet appareil ? Il ne recevra plus rien, et ce navigateur devra être reconfiguré.')) return;
    await api('/api/me', { method: 'DELETE' });
    location.reload();
  };
  setupDrop(); setupPaste(); setupKeys();
}

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  state.config = await api('/api/config');
  bindUi();
  try {
    const d = await api('/api/me');
    state.me = d.device;
    await startApp(d.defaultTargets);
  } catch (e) {
    if (e.status === 401) showSetup();
    else { document.body.innerHTML = '<p class="empty">Serveur Relay injoignable.</p>'; }
  }
}
boot();
