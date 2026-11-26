// Relay — interface web (sans framework, sans build).

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/></svg>',
  laptop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/></svg>',
  desktop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/></svg>',
  server: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/></svg>',
  tablet: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/></svg>',
  file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7 9l5-5 5 5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>'
};
const KIND_LABEL = { phone: 'Téléphone', laptop: 'Portable', desktop: 'Fixe', server: 'Serveur', tablet: 'Tablette' };

const state = {
  config: null, me: null, devices: [], box: [], archive: [],
  view: 'box', filter: 'all',
  pending: { files: [] },
  busy: new Set(),
  lastTarget: localStorage.getItem('relay.lastTarget') || null,
  pip: null
};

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
const isImage = (it) => it.type === 'file' && /^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml|heic)$/i.test(it.mime || '');
const kindOf = (it) => it.type === 'link' ? 'Lien' : it.type === 'file' ? (isImage(it) ? 'Image' : 'Fichier') : looksLikeCode(it.text || '') ? 'Commande' : 'Texte';
const fileUrl = (it, extra = '') => `/api/items/${it.id}/file${extra}`;

// ---------- Presse-papiers ----------
async function copyText(text) {
  const t = text.replace(/\n+$/, '');
  try { await navigator.clipboard.writeText(t); return true; } catch {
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

// ---------- Chargement ----------
async function loadDevices() {
  const d = await api('/api/devices');
  state.devices = d.devices;
  state.me = d.devices.find((x) => x.id === d.me) || state.me;
  renderMe(); renderTargets(); renderPip();
}
async function refresh() {
  const [box, archive] = await Promise.all([api('/api/box'), api('/api/archive')]);
  state.box = box.items; state.archive = archive.items;
  renderBox(); renderArchive(); renderPip();
}

// ---------- Rendu : en-tête ----------
function renderMe() {
  if (!state.me) return;
  $('#me-name').textContent = state.me.name;
  $('#me-dot').style.background = state.me.color;
  $('#box-title').textContent = `Pour ${state.me.name}`;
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
function otherDevices() { return state.devices.filter((d) => d.id !== state.me?.id); }
function targetList() {
  const others = otherDevices();
  const list = others.map((d) => ({ id: d.id, name: d.name, color: d.color, kind: d.kind, online: d.online }));
  if (others.length > 1) list.unshift({ id: 'all', name: 'Tous', color: 'var(--text)', all: true });
  return list;
}
function renderTargets() {
  const el = $('#targets');
  const list = targetList();
  if (!list.length) {
    el.innerHTML = '<div class="targets-empty">Ouvre Relay sur un autre appareil pour pouvoir lui envoyer quelque chose.</div>';
    return;
  }
  el.innerHTML = list.map((t, i) => `
    <button type="button" class="target" data-target="${esc(t.id)}" title="Envoyer à ${esc(t.name)}${i < 9 ? ` (touche ${i + 1})` : ''}">
      <span class="dot" style="background:${esc(t.color)}"></span><span class="name">${esc(t.name)}</span>
      ${i < 9 ? `<span class="key" aria-hidden="true">${i + 1}</span>` : ''}
      ${t.online ? '<span class="online" title="En ligne"></span>' : ''}
    </button>`).join('');
}

// ---------- Rendu : boîte ----------
function itemBody(it, { compact = false } = {}) {
  if (it.type === 'link') return `<span class="link">${esc(it.text)}</span>`;
  if (it.type === 'text') {
    return looksLikeCode(it.text) ? `<pre class="code">${esc(it.text)}</pre>` : `<p class="prose">${esc(it.text)}</p>`;
  }
  if (isImage(it) && !compact) {
    return `<img class="thumb" src="${fileUrl(it, '?inline=1')}" alt="${esc(it.fileName)}" loading="lazy">`;
  }
  return `<span class="file-row">${ICONS.file}<span class="fname">${esc(it.fileName)}</span><span class="fsize">${humanSize(it.fileSize)}</span></span>`;
}
function actionLabel(it) {
  if (it.type === 'link') return 'Ouvrir';
  if (isImage(it)) return "Copier l'image";
  if (it.type === 'file') return 'Télécharger';
  return 'Copier';
}
function renderBox() {
  const list = $('#box-list');
  $('#box-count').textContent = state.box.length || '';
  $('#box-sub').textContent = state.box.length ? 'Clique pour récupérer' : '';
  renderMe();
  if (!state.box.length) {
    list.innerHTML = `<li class="empty"><img src="/img/symbole.webp" alt=""><br>Rien en attente.<br>Ce que tu as récupéré se trouve dans l'archive.</li>`;
    return;
  }
  list.innerHTML = state.box.map((it) => {
    const extraLines = it.type === 'text' && looksLikeCode(it.text) ? it.text.split('\n').length - 6 : 0;
    return `
    <li>
      <div class="card" role="button" tabindex="0" data-take="${it.id}" aria-label="${esc(actionLabel(it))} : ${esc(it.fileName || it.text)}">
        <span class="meta">
          <span class="dot" style="background:${esc(it.sender.color)}"></span>
          <span class="who">${esc(it.sender.name)}</span><span>${ago(it.createdAt)}</span>
          <span class="type-tag">${kindOf(it)}${it.target === 'all' ? ' · à tous' : ''}</span>
        </span>
        ${itemBody(it)}
        ${isImage(it) ? `<span class="file-row"><span class="fname muted small">${esc(it.fileName)}</span><span class="fsize">${humanSize(it.fileSize)}</span></span>` : ''}
        ${it.big ? `<span class="warn">Plus de ${humanSize(state.config.bigFileBytes)} · supprimé du serveur dès sa récupération</span>` : ''}
        <span class="card-foot">
          ${extraLines > 0 ? `<button type="button" class="more" data-expand>+ ${extraLines} lignes</button>` : ''}
          <span class="action" data-label>${actionLabel(it)}</span>
        </span>
      </div>
    </li>`;
  }).join('');
}

async function take(id, cardEl) {
  const it = state.box.find((x) => x.id === id);
  if (!it || state.busy.has(id)) return;
  state.busy.add(id);
  const label = cardEl?.querySelector('[data-label]');
  const done = (txt) => { if (label) { label.textContent = txt + ' ✓'; label.classList.add('done'); } };
  try {
    if (it.type === 'file' && !isImage(it)) {
      download(fileUrl(it, '?take=1'));
      done(it.big ? 'Téléchargement lancé' : 'Téléchargement lancé');
      // le serveur compte la récupération à la fin du transfert ; l'élément quitte la boîte à ce moment-là
      setTimeout(() => { state.busy.delete(id); refresh(); }, 1500);
      return;
    }
    if (it.type === 'link') { window.open(it.text, '_blank', 'noopener'); done('Ouvert'); }
    else if (isImage(it)) {
      try { await copyImage(it); done('Image copiée'); }
      catch { download(fileUrl(it)); done('Téléchargée'); }
    } else {
      if (!(await copyText(it.text))) throw new Error('copie impossible');
      done('Copié');
    }
    await api(`/api/items/${id}/retrieve`, { method: 'POST' });
    setTimeout(() => { cardEl?.classList.add('leaving'); }, 900);
    setTimeout(() => { state.busy.delete(id); refresh(); }, 1250);
  } catch (e) {
    state.busy.delete(id);
    toast("Impossible de copier : vérifie que Relay est ouvert en HTTPS.");
  }
}

// ---------- Rendu : archive ----------
function renderArchive() {
  const cfg = state.config;
  $('#archive-note').textContent = `Conservé ${cfg.retentionDays} jours après l'envoi. Les fichiers de plus de ${humanSize(cfg.bigFileBytes)} sont supprimés dès leur récupération.`;
  const items = state.archive.filter((it) => state.filter === 'all' || (state.filter === 'sent' ? it.sentByMe : !it.sentByMe));
  const el = $('#archive-list');
  if (!items.length) { el.innerHTML = '<div class="empty">Rien ici pour l\'instant.</div>'; return; }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  const groups = [['Aujourd’hui', (t) => t >= t0], ['Hier', (t) => t >= t0 - 864e5], ['Cette semaine', (t) => t >= t0 - 6 * 864e5], ['Plus ancien', () => true]];
  const buckets = groups.map(() => []);
  items.forEach((it) => { const i = groups.findIndex(([, f]) => f(it.createdAt)); buckets[i].push(it); });
  el.innerHTML = groups.map(([title], gi) => !buckets[gi].length ? '' : `
    <h3 class="group-title">${title}</h3>
    <ul class="group">${buckets[gi].map(archiveRow).join('')}</ul>`).join('');
}
function archiveRow(it) {
  const who = it.sentByMe ? `Vers ${it.target === 'all' ? 'tous' : esc(it.targetDevice?.name || '?')}` : `De ${esc(it.sender.name)}`;
  const color = it.sentByMe ? (it.targetDevice?.color || 'var(--text)') : it.sender.color;
  const days = Math.ceil((it.expiresAt - Date.now()) / 864e5);
  const text = it.type === 'file' ? `${it.fileName} · ${humanSize(it.fileSize)}` : it.text;
  const mono = it.type === 'text' && looksLikeCode(it.text);
  let actions = '';
  if (!(it.type === 'file' && it.fileDeleted)) {
    actions += `<button type="button" class="mini-btn" data-again="${it.id}">${it.type === 'link' ? 'Ouvrir' : isImage(it) ? 'Copier' : it.type === 'file' ? 'Télécharger' : 'Copier'}</button>`;
    actions += `<button type="button" class="mini-btn" data-resend="${it.id}">Renvoyer</button>`;
  }
  if (it.sentByMe) actions += `<button type="button" class="mini-btn icon" data-delete="${it.id}" aria-label="Supprimer" title="Supprimer">${ICONS.trash}</button>`;
  const sub = it.type === 'file' && it.fileDeleted
    ? `<span class="row-sub">Fichier supprimé après récupération (plus de ${humanSize(state.config.bigFileBytes)})</span>`
    : `<span class="row-sub ${days <= 3 ? 'soon' : ''}">${days <= 3 ? `Supprimé dans ${days} jour${days > 1 ? 's' : ''}` : `Conservé encore ${days} jours`}</span>`;
  return `
    <li class="row">
      <span class="meta"><span class="dot" style="background:${esc(color)}"></span><span class="who">${who}</span><span>${ago(it.createdAt)}</span><span class="type-tag">${kindOf(it)}</span></span>
      <span class="row-main"><span class="row-text ${mono ? 'mono' : ''} ${it.fileDeleted ? 'gone' : ''}" title="${esc(text)}">${esc(text)}</span><span class="row-actions">${actions}</span></span>
      ${sub}
    </li>`;
}
async function again(id, btn) {
  const it = state.archive.find((x) => x.id === id);
  if (!it) return;
  try {
    if (it.type === 'link') window.open(it.text, '_blank', 'noopener');
    else if (isImage(it)) await copyImage(it);
    else if (it.type === 'file') download(fileUrl(it));
    else await copyText(it.text);
    const old = btn.textContent; btn.textContent = it.type === 'file' ? 'Lancé ✓' : it.type === 'link' ? 'Ouvert ✓' : 'Copié ✓';
    setTimeout(() => { btn.textContent = old; }, 1200);
  } catch { toast('Action impossible sur cet appareil.'); }
}
function openResend(id) {
  const dlg = $('#resend');
  $('#resend-targets').innerHTML = targetList().map((t) => `
    <button type="button" class="target" data-resend-to="${esc(t.id)}"><span class="dot" style="background:${esc(t.color)}"></span><span class="name">${esc(t.name)}</span></button>`).join('')
    || '<div class="targets-empty">Aucun autre appareil.</div>';
  dlg.dataset.item = id;
  dlg.showModal();
}

// ---------- Envoi ----------
function pendingText() { return $('#compose-text').value; }
function hasPending() { return pendingText().trim() !== '' || state.pending.files.length > 0; }
function renderPending() {
  $('#attachments').innerHTML = state.pending.files.map((f, i) => `
    <span class="chip"><span class="name">${esc(f.name)}</span><span class="size">${humanSize(f.size)}</span>
      <button type="button" data-unattach="${i}" aria-label="Retirer ${esc(f.name)}">${ICONS.x}</button></span>`).join('');
  $('#composer').classList.toggle('ready', hasPending());
  const t = $('#compose-text');
  t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 220) + 'px';
  t.style.fontFamily = t.value && !looksLikeCode(t.value) ? 'inherit' : '';
  renderPip();
}
function attach(files) {
  for (const f of files) if (f && f.size !== undefined) state.pending.files.push(f);
  renderPending();
}
function clearPending() {
  $('#compose-text').value = ''; state.pending.files = []; renderPending();
}
function nudge() {
  const c = $('#composer'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
  $('#compose-text').focus();
}

function sendPending(targetId) {
  if (!hasPending()) { nudge(); return Promise.resolve(false); }
  const t = targetList().find((x) => x.id === targetId);
  const text = pendingText();
  const files = state.pending.files.slice();
  const form = new FormData();
  form.append('target', targetId);
  if (text.trim()) form.append('text', text);
  files.forEach((f) => form.append('file', f, f.name));
  state.lastTarget = targetId; localStorage.setItem('relay.lastTarget', targetId);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const bar = $('#progress-bar');
    const showProgress = files.reduce((n, f) => n + f.size, 0) > 2e6;
    if (showProgress) { $('#progress').hidden = false; bar.style.width = '0'; }
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && showProgress) bar.style.width = (e.loaded / e.total * 100) + '%'; };
    xhr.onload = () => {
      $('#progress').hidden = true;
      if (xhr.status >= 200 && xhr.status < 300) {
        const created = JSON.parse(xhr.responseText).items;
        clearPending();
        toast(`Envoyé à ${t ? t.name : 'l’appareil'}`, {
          label: 'Annuler',
          run: async () => {
            await Promise.all(created.map((it) => api(`/api/items/${it.id}`, { method: 'DELETE' }).catch(() => {})));
            $('#compose-text').value = text; state.pending.files = files; renderPending(); refresh();
            toast('Envoi annulé');
          }
        });
        refresh();
        resolve(true);
      } else {
        let msg = 'Envoi impossible';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
        toast(msg); resolve(false);
      }
    };
    xhr.onerror = () => { $('#progress').hidden = true; toast('Connexion au serveur perdue'); resolve(false); };
    xhr.open('POST', '/api/items');
    xhr.send(form);
  });
}

// ---------- Glisser-déposer et coller ----------
function setupDrop() {
  let depth = 0;
  const overlay = $('#drop-overlay');
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    attach(e.dataTransfer.files);
    setView('box');
    toast('Choisis l’appareil de destination');
  });
  document.addEventListener('paste', (e) => {
    if (state.view !== 'box' || $('#setup').hidden === false) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {
      e.preventDefault();
      attach(files.map((f, i) => (f.name && f.name !== 'image.png') ? f
        : new File([f], `Capture ${new Date().toLocaleString('fr-FR').replace(/[/:]/g, '-')}${i ? '-' + i : ''}.png`, { type: f.type })));
      return;
    }
    if (document.activeElement !== $('#compose-text')) {
      const text = e.clipboardData?.getData('text');
      if (text) { e.preventDefault(); $('#compose-text').value = text; renderPending(); $('#compose-text').focus(); }
    }
  });
}

// ---------- Clavier ----------
function setupKeys() {
  document.addEventListener('keydown', (e) => {
    if (!$('#setup').hidden || document.querySelector('dialog[open]')) return;
    const inField = ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName);
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && hasPending()) {
      e.preventDefault();
      const list = targetList();
      const t = list.find((x) => x.id === state.lastTarget) || list[0];
      if (t) sendPending(t.id);
      return;
    }
    if (e.key === 'Escape' && hasPending()) { clearPending(); document.activeElement?.blur(); return; }
    if (inField || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key) && state.view === 'box' && hasPending()) {
      const t = targetList()[parseInt(e.key, 10) - 1];
      if (t) { e.preventDefault(); sendPending(t.id); }
      return;
    }
    if (e.key === 'Enter' && state.view === 'box' && state.box.length && !e.target.closest?.('.card, button')) {
      e.preventDefault();
      const first = state.box[0];
      take(first.id, document.querySelector(`[data-take="${first.id}"]`));
    }
  });
}

// ---------- Réglages / premier lancement ----------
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
    const k = e.target.closest('[data-kind]'); const c = e.target.closest('[data-color]');
    const b = k || c; if (!b) return;
    b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
}
const picked = (root, attr) => root.querySelector(`[${attr}][aria-pressed="true"]`)?.getAttribute(attr);

function guessKind() {
  const ua = navigator.userAgent;
  if (/Android|iPhone/i.test(ua)) return 'phone';
  if (/iPad/i.test(ua)) return 'tablet';
  if (/Linux/i.test(ua) && !/Android/i.test(ua)) return 'server';
  if (/Windows/i.test(ua)) return 'desktop';
  return 'laptop';
}
function guessName() {
  const ua = navigator.userAgent;
  if (/Pixel/i.test(ua)) return 'Pixel';
  if (/Android/i.test(ua)) return 'Android';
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
  const used = new Set(state.devices.map((d) => d.color));
  $('#setup-colors').innerHTML = colorButtons(state.config.colors.find((c) => !used.has(c)) || state.config.colors[0]);
  $('#setup-name').focus();
}

function openSettings() {
  const f = $('#settings');
  $('#set-name').value = state.me.name;
  $('#set-kinds').innerHTML = kindButtons(state.me.kind);
  $('#set-colors').innerHTML = colorButtons(state.me.color);
  updateNotifState();
  f.showModal();
}

// ---------- Notifications push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function enablePush() {
  if (!pushSupported()) { toast('Notifications indisponibles ici (HTTPS requis).'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Notifications refusées'); updateNotifState(); return; }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(state.config.vapidPublicKey) });
  await api('/api/push', { json: { subscription: sub.toJSON() } });
  toast('Notifications activées');
  updateNotifState();
}
function updateNotifState() {
  const banner = $('#notif-banner');
  const btn = $('#set-notif'); const st = $('#set-notif-state');
  if (!pushSupported()) {
    banner.hidden = true; btn.hidden = true; st.textContent = 'Indisponible sur ce navigateur ou sans HTTPS.'; return;
  }
  const p = Notification.permission;
  banner.hidden = p !== 'default' || localStorage.getItem('relay.notifDismissed') === '1';
  btn.hidden = p === 'granted' || p === 'denied';
  st.textContent = p === 'granted' ? 'Activées sur cet appareil.' : p === 'denied' ? 'Bloquées dans les réglages du navigateur.' : '';
}

// ---------- Fenêtre épinglée (Document Picture-in-Picture) ----------
async function openPip() {
  if (state.pip) { state.pip.focus(); return; }
  const w = await window.documentPictureInPicture.requestWindow({ width: 280, height: 320 });
  const link = w.document.createElement('link'); link.rel = 'stylesheet'; link.href = '/app.css';
  w.document.head.appendChild(link);
  w.document.title = 'Relay';
  const root = w.document.createElement('div'); root.className = 'pip idle'; root.id = 'pip';
  w.document.body.appendChild(root);
  state.pip = w; state.pipSent = null;
  w.addEventListener('pagehide', () => { state.pip = null; });
  const drop = (e) => { e.preventDefault(); root.querySelector('.pip-drop')?.classList.remove('over'); attach(e.dataTransfer.files); };
  w.document.addEventListener('dragover', (e) => { e.preventDefault(); root.querySelector('.pip-drop')?.classList.add('over'); });
  w.document.addEventListener('dragleave', () => root.querySelector('.pip-drop')?.classList.remove('over'));
  w.document.addEventListener('drop', drop);
  w.document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) attach(files);
    else { const t = e.clipboardData?.getData('text'); if (t) { $('#compose-text').value = t; renderPending(); } }
  });
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-pip-target]');
    if (t) {
      if (!hasPending()) return;
      const name = targetList().find((x) => x.id === t.dataset.pipTarget)?.name;
      if (await sendPending(t.dataset.pipTarget)) {
        state.pipSent = name; renderPip();
        setTimeout(() => { state.pipSent = null; renderPip(); }, 1800);
      }
      return;
    }
    if (e.target.closest('[data-pip-last]') && state.box[0]) {
      const it = state.box[0];
      if (it.type === 'text') { await w.navigator.clipboard.writeText(it.text.replace(/\n+$/, '')); await api(`/api/items/${it.id}/retrieve`, { method: 'POST' }); refresh(); }
      else { window.focus(); take(it.id, document.querySelector(`[data-take="${it.id}"]`)); }
    }
  });
  renderPip();
}
function renderPip() {
  if (!state.pip) return;
  const root = state.pip.document.getElementById('pip');
  if (!root) return;
  const ready = hasPending();
  root.className = 'pip' + (ready ? '' : ' idle');
  const nFiles = state.pending.files.length;
  const what = nFiles ? (nFiles === 1 ? state.pending.files[0].name : `${nFiles} fichiers`) : pendingText().trim().slice(0, 40);
  const zone = state.pipSent
    ? `<div class="pip-drop sent">${ICONS.check}<span>Envoyé à ${esc(state.pipSent)}</span></div>`
    : ready
      ? `<div class="pip-drop ready"><span>${esc(what)}</span><span class="sub">Choisis l'appareil</span></div>`
      : `<div class="pip-drop">${ICONS.upload}<span>Dépose ici</span><span class="sub">ou colle avec ⌘V</span></div>`;
  const targets = targetList().map((t) => `
    <button type="button" class="pip-target" data-pip-target="${esc(t.id)}" aria-label="Envoyer à ${esc(t.name)}">
      <span class="ring" style="border-color:${esc(t.color)}">${t.all ? '∗' : esc(t.name.slice(0, 1).toUpperCase())}</span><span class="label">${esc(t.name)}</span>
    </button>`).join('');
  const last = state.box[0];
  root.innerHTML = `${zone}<div class="pip-targets">${targets}</div>
    <button type="button" class="pip-last" data-pip-last ${last ? '' : 'disabled'}>
      <span class="count">${state.box.length || ''}</span>
      <span class="label">${last ? `De ${esc(last.sender.name)} · ${esc(last.fileName || last.text)}` : 'Rien en attente'}</span>
      ${last ? `<span class="go">${actionLabel(last)}</span>` : ''}
    </button>`;
}

// ---------- Partage Android (le service worker a mis le contenu de côté) ----------
async function loadShared() {
  const params = new URLSearchParams(location.search);
  if (!params.has('shared')) return;
  history.replaceState(null, '', '/');
  try {
    const cache = await caches.open('relay-share');
    const keys = await cache.keys();
    const files = [];
    for (const req of keys) {
      const res = await cache.match(req);
      if (req.url.endsWith('/text')) { $('#compose-text').value = await res.text(); }
      else {
        const blob = await res.blob();
        files.push(new File([blob], decodeURIComponent(res.headers.get('x-name') || 'fichier'), { type: blob.type }));
      }
      await cache.delete(req);
    }
    attach(files);
    toast('Choisis l’appareil de destination');
  } catch { /* rien */ }
}

// ---------- Temps réel ----------
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('change', () => refresh().catch(() => {}));
  es.addEventListener('devices', () => loadDevices().catch(() => {}));
  es.onopen = () => { refresh().catch(() => {}); loadDevices().catch(() => {}); };
}

// ---------- Démarrage ----------
async function startApp() {
  $('#setup').hidden = true; $('#app').hidden = false;
  setView('box');
  await loadDevices();
  await refresh();
  updateNotifState();
  connectEvents();
  loadShared();
  if ('documentPictureInPicture' in window) $('#pin-btn').hidden = false;
  setInterval(() => { if (state.view === 'box') renderBox(); }, 60000);
}

function bindUi() {
  $('#tab-box').onclick = () => setView('box');
  $('#tab-archive').onclick = () => setView('archive');
  $('#me-btn').onclick = openSettings;
  $('#pin-btn').onclick = () => openPip().catch(() => toast('Fenêtre épinglée indisponible'));
  $('#notif-enable').onclick = () => enablePush().catch((e) => toast(e.message));
  $('#set-notif').onclick = () => enablePush().catch((e) => toast(e.message));
  $('#compose-text').addEventListener('input', renderPending);
  $('#file-input').addEventListener('change', (e) => { attach(e.target.files); e.target.value = ''; });
  $('#composer').addEventListener('submit', (e) => e.preventDefault());
  $('#targets').addEventListener('click', (e) => { const b = e.target.closest('[data-target]'); if (b) sendPending(b.dataset.target); });
  $('#attachments').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unattach]'); if (!b) return;
    state.pending.files.splice(parseInt(b.dataset.unattach, 10), 1); renderPending();
  });
  $('#box-list').addEventListener('click', (e) => {
    const more = e.target.closest('[data-expand]');
    if (more) { e.stopPropagation(); more.closest('.card').querySelector('.code')?.classList.add('expanded'); more.remove(); return; }
    const card = e.target.closest('[data-take]'); if (card) take(card.dataset.take, card);
  });
  $('#box-list').addEventListener('keydown', (e) => {
    const card = e.target.closest('[data-take]');
    if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); take(card.dataset.take, card); }
  });
  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-selected', x === b));
    renderArchive();
  }));
  $('#archive-list').addEventListener('click', async (e) => {
    const a = e.target.closest('[data-again]'); if (a) return again(a.dataset.again, a);
    const r = e.target.closest('[data-resend]'); if (r) return openResend(r.dataset.resend);
    const d = e.target.closest('[data-delete]');
    if (d) { await api(`/api/items/${d.dataset.delete}`, { method: 'DELETE' }); toast('Supprimé'); refresh(); }
  });
  $('#resend-targets').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-resend-to]'); if (!b) return;
    const dlg = $('#resend'); dlg.close();
    try {
      await api(`/api/items/${dlg.dataset.item}/resend`, { json: { target: b.dataset.resendTo } });
      toast(`Renvoyé à ${b.querySelector('.name').textContent}`); refresh();
    } catch (err) { toast(err.message); }
  });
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
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    const root = $('#settings-form');
    try {
      const d = await api('/api/me', { method: 'PATCH', json: { name: $('#set-name').value, kind: picked(root, 'data-kind'), color: picked(root, 'data-color') } });
      state.me = d.device; $('#settings').close(); loadDevices(); refresh();
    } catch (err) { toast(err.message); }
  });
  $('#set-forget').onclick = async () => {
    if (!confirm('Oublier cet appareil ? Sa boîte et son archive ne seront plus accessibles ici.')) return;
    await api('/api/me', { method: 'DELETE' });
    location.reload();
  };
  $('#notif-close').onclick = () => { localStorage.setItem('relay.notifDismissed', '1'); updateNotifState(); };
  setupDrop(); setupKeys();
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
