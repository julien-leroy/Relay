// Relay — interface web (sans framework, sans build).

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
  all: svg('<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a12 12 0 0 1 0 16M12 4a12 12 0 0 0 0 16"/>')
};
const KIND_LABEL = { phone: 'Téléphone', laptop: 'Portable', desktop: 'Fixe', server: 'Serveur', tablet: 'Tablette' };

// ---------- Préférences locales (par appareil) ----------
const DEFAULT_PREFS = { pasteAnywhere: true, dragDrop: true, shortcuts: true, showPin: true, badge: true, sound: false };
const prefs = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('relay.prefs') || '{}') };
const savePrefs = () => localStorage.setItem('relay.prefs', JSON.stringify(prefs));

const state = {
  config: null, me: null, devices: [], box: [], archive: [],
  view: 'box', filter: 'all', search: '',
  pending: { files: [] },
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
const isImage = (it) => it.type === 'file' && /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(it.mime || '');
const TEXT_EXT = /\.(txt|md|sh|bash|zsh|py|js|ts|json|ya?ml|toml|ini|conf|cfg|env|log|csv|xml|html|css|sql|rb|go|rs|php|java|c|h|cpp|service|caddyfile)$/i;
const isTextFile = (it) => it.type === 'file' && it.fileSize < 2e6 && (/^text\/|json|xml|javascript|x-sh|yaml|toml/.test(it.mime || '') || TEXT_EXT.test(it.fileName || ''));
const kindOf = (it) => it.type === 'link' ? 'Lien' : it.type === 'file' ? (isImage(it) ? 'Image' : 'Fichier') : looksLikeCode(it.text || '') ? 'Commande' : 'Texte';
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
  } catch {
    flash(false, 'Impossible');
    toast(action === 'copy' ? 'Copie impossible : Relay doit être ouvert en HTTPS.' : 'Action impossible sur cet appareil.');
    return false;
  }
}

function actionButtons(it, { done = false } = {}) {
  const btns = actionsFor(it).map((a) => `
    <button type="button" class="act ${a.primary ? 'primary-act' : ''}" data-act="${a.id}" data-id="${it.id}" aria-label="${esc(a.label)}" data-tip="${esc(a.label)}">${a.icon}</button>`);
  if (done) btns.push(`<button type="button" class="act" data-act="done" data-id="${it.id}" aria-label="Marquer comme récupéré" data-tip="Marquer comme récupéré">${ICONS.check}</button>`);
  return btns.join('');
}

// ---------- Toast ----------
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { el.hidden = true; action.run(); };
    el.appendChild(b);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 5000 : 2600);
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
  $('#tab-box').setAttribute('aria-selected', v === 'box');
  $('#tab-archive').setAttribute('aria-selected', v === 'archive');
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
function toggleTarget(id) {
  if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
  saveSelected(); renderTargets(); renderPip();
}

// ---------- Rendu : boîte ----------
function itemBody(it) {
  if (it.type === 'link') return `<a class="link" href="${esc(it.text)}" target="_blank" rel="noopener">${esc(it.text)}</a>`;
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
        <span class="type-tag">${kindOf(it)}</span>
      </span>
      ${itemBody(it)}
      ${it.big ? `<span class="warn">Plus de ${humanSize(state.config.bigFileBytes)} · supprimé du serveur dès que tous les destinataires l'ont récupéré</span>` : ''}
      <span class="card-foot">
        ${extra > 0 ? `<button type="button" class="more" data-expand>+ ${extra} lignes</button>` : ''}
        <span class="spacer"></span>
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
    if (!q) return true;
    return [it.text, it.fileName, it.sender.name, ...it.targets.map((t) => t.name)].some((s) => s && s.toLowerCase().includes(q));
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
  const text = it.type === 'file' ? `${it.fileName} · ${humanSize(it.fileSize)}` : it.text;
  const mono = it.type === 'text' && looksLikeCode(it.text);
  const gone = it.type === 'file' && it.fileDeleted;
  let actions = actionButtons(it);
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
      <span class="row-sub"><span>${receiptLine(it)}</span><span class="${days <= 3 ? 'soon' : ''}">${days <= 3 ? `Supprimé dans ${days} j` : `Encore ${days} j`}</span></span>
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
const hasPending = () => pendingText().trim() !== '' || state.pending.files.length > 0;
function renderPending() {
  $('#attachments').innerHTML = state.pending.files.map((f, i) => `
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
function clearPending() { $('#compose-text').value = ''; state.pending.files = []; renderPending(); }
function nudge() {
  const c = $('#compose-box'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  $('#compose-text').focus();
}
function selectedNames() {
  return otherDevices().filter((d) => state.selected.has(d.id)).map((d) => d.name);
}

function sendPending() {
  if (!hasPending()) { nudge(); return Promise.resolve(false); }
  const targets = [...state.selected];
  const names = selectedNames();
  const text = pendingText();
  const files = state.pending.files.slice();
  const form = new FormData();
  form.append('targets', targets.join(','));
  if (text.trim()) form.append('text', text);
  files.forEach((f) => form.append('file', f, f.name));
  const btn = $('#send-btn'); btn.disabled = true;

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const bar = $('#progress-bar');
    const showProgress = files.reduce((n, f) => n + f.size, 0) > 2e6;
    if (showProgress) { $('#progress').hidden = false; bar.style.width = '0'; }
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && showProgress) bar.style.width = (e.loaded / e.total * 100) + '%'; };
    const end = () => { btn.disabled = false; $('#progress').hidden = true; };
    xhr.onload = () => {
      end();
      if (xhr.status >= 200 && xhr.status < 300) {
        const created = JSON.parse(xhr.responseText).items;
        clearPending();
        toast(names.length ? `Envoyé à ${names.join(', ')}` : 'Envoyé à tous', {
          label: 'Annuler',
          run: async () => {
            await Promise.all(created.map((it) => api(`/api/items/${it.id}`, { method: 'DELETE' }).catch(() => {})));
            $('#compose-text').value = text; state.pending.files = files; renderPending();
            toast('Envoi annulé');
          }
        });
        resolve(names.length ? names.join(', ') : 'tous');
      } else {
        let msg = 'Envoi impossible';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
        toast(msg); resolve(false);
      }
    };
    xhr.onerror = () => { end(); toast('Connexion au serveur perdue'); resolve(false); };
    xhr.open('POST', '/api/items');
    xhr.send(form);
  });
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
    attach(e.dataTransfer.files);
    setView('box');
  });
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
    desc: isAndroid ? 'Envoie une photo, un lien ou un fichier depuis n’importe quelle appli : Partager → Relay.' : 'Disponible uniquement sur Android.',
    status: !isAndroid ? ['na', 'Non disponible'] : installed ? ['on', 'Actif'] : ['off', 'Installe l’appli d’abord'],
    control: isAndroid && !installed && state.installPrompt ? { type: 'button', label: 'Installer', run: installApp } : null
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
      </div>
      <div class="access-ctrl">
        ${r.extra ? `<button type="button" class="secondary small-btn" data-extra="${i}">${esc(r.extra.label)}</button>` : ''}
        ${r.control?.type === 'button' ? `<button type="button" class="primary small-btn" data-ctrl="${i}">${esc(r.control.label)}</button>` : ''}
        ${r.control?.type === 'switch' ? `<button type="button" class="switch" role="switch" aria-checked="${r.control.on}" aria-label="${esc(r.title)}" data-ctrl="${i}"><span></span></button>` : ''}
      </div>
    </li>`).join('');
  list.onclick = async (e) => {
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

// ---------- Partage Android (le service worker a mis le contenu de côté) ----------
async function loadShared() {
  const params = new URLSearchParams(location.search);
  if (!params.has('shared')) return;
  history.replaceState(null, '', '/');
  try {
    const cache = await caches.open('relay-share');
    const files = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (req.url.endsWith('/text')) $('#compose-text').value = await res.text();
      else files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('x-name') || 'fichier'), { type: res.headers.get('content-type') || '' }));
      await cache.delete(req);
    }
    attach(files);
    toast('Prêt à envoyer : choisis les destinataires puis Envoyer');
  } catch { /* rien */ }
}

// ---------- Temps réel ----------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('change', () => refresh().catch(() => {}));
  es.addEventListener('devices', () => loadDevices().catch(() => {}));
  es.onopen = () => { state.connected = true; refresh().catch(() => {}); loadDevices().catch(() => {}); };
  es.onerror = () => { state.connected = false; };
}

// ---------- Démarrage ----------
async function startApp() {
  $('#setup').hidden = true; $('#app').hidden = false;
  setView('box');
  await loadDevices();
  await refresh();
  updateNotifBanner(); updatePinBtn(); updatePasteBtn();
  connectEvents();
  loadShared();
  setInterval(() => { if (state.view === 'box') renderBox(); else renderArchive(); }, 60000);
}

function bindUi() {
  $('#tab-box').onclick = () => setView('box');
  $('#tab-archive').onclick = () => setView('archive');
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
  $('#compose-box').addEventListener('drop', (e) => { if (!prefs.dragDrop) { e.preventDefault(); e.stopPropagation(); attach(e.dataTransfer.files); } });
  $('#targets').addEventListener('click', (e) => { const b = e.target.closest('[data-toggle]'); if (b) toggleTarget(b.dataset.toggle); });
  $('#attachments').addEventListener('click', (e) => {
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
    await startApp();
  } catch (e) {
    if (e.status === 401) showSetup();
    else { document.body.innerHTML = '<p class="empty">Serveur Relay injoignable.</p>'; }
  }
}
boot();
