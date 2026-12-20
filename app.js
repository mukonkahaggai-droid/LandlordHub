/* Landlord Hub — app: routing, screens for landlord / tenant / caretaker, actions.
   Data lives on this device (localStorage) so the app keeps working during power cuts
   and with no data bundle. A backend would sync it later. */
(function () {
  const { money, fmtDate, fmtDay, iso, parse } = LH;
  const KEY = 'landlordhub.v1';
  const SKEY = 'landlordhub.session';
  const app = document.getElementById('app');
  const sheetRoot = document.getElementById('sheet-root');
  const toastEl = document.getElementById('toast');

  let state, session;
  const ui = { tenantFilter: 'all', tenantQuery: '', propFilter: 'all', login: { step: 'phone', phone: '' } };

  /* ---------- Storage ---------- */
  function load() {
    try { state = JSON.parse(localStorage.getItem(KEY)); } catch (e) { state = null; }
    if (!state || state.version !== 1) { state = LH.seed(LH.today()); save(); }
    // One-time rename: the sample landlord is now Haggai Mukonka (also fixes data already saved on a phone).
    if (state.landlord && state.landlord.name === 'Mwila Banda') {
      state = JSON.parse(JSON.stringify(state).split('Mwila Banda').join('Haggai Mukonka')
        .split('mwila.banda@example.com').join('haggai.mukonka@example.com')
        .split('Banda Properties').join('Mukonka Properties'));
      save();
    }
    // Landlord Hub keeps no ID numbers (NRC, passport, TPIN): wipe any that older versions saved.
    if (stripIds(state)) save();
    // Deductions were added later: give older saved data a sample history too.
    if (!Array.isArray(state.deductions)) { state.deductions = LH.seedDeductions(state, LH.today()); save(); }
    // Rooms and tenancies were added later: older saved data is moved over (nothing is lost).
    let sess0 = null; try { sess0 = JSON.parse(localStorage.getItem(SKEY)); } catch (e) {}
    if (!(sess0 && sess0.member)) { const moved = LH.migrate(state), sealed = LH.sealRecords(state); if (moved || sealed) saveLocal(); }
    // Messages were added later: start with a couple of sample replies.
    if (!Array.isArray(state.messages)) { state.messages = LH.seedMessages(state, LH.today()); save(); }
    try { session = JSON.parse(localStorage.getItem(SKEY)); } catch (e) { session = null; }
  }
  function saveLocal() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ } }
  // Saves on this device and, when syncing is on, sends what changed online (see sync.js).
  function save() {
    // Rooms, tenancies and payment links stay complete (a tenant's or caretaker's phone only holds their share).
    // Confirmed payments and notices get their fingerprint here, and are never changed afterwards.
    if (!(session && session.member)) { LH.migrate(state); LH.sealRecords(state); }
    saveLocal(); if (syncOn()) window.LHSync.push();
    if (window.LHNative && window.LHNative.notify) scheduleRentNotes(); // a payment may cancel a reminder
  }

  /* ---------- Records online (Phase 3) ----------
     A landlord signed in with their phone number can keep their records online, so all their
     devices show the same records. The demo never syncs. */
  const CLOUD_KEY = 'landlordhub.cloud';
  const cloudPref = () => { try { return JSON.parse(localStorage.getItem(CLOUD_KEY)) || {}; } catch (e) { return {}; } };
  const setCloudPref = (v) => { try { v ? localStorage.setItem(CLOUD_KEY, JSON.stringify(v)) : localStorage.removeItem(CLOUD_KEY); } catch (e) {} };
  let syncStatus = 'off';
  // Syncing runs only for a landlord signed in online on this device, who switched it on.
  const syncAllowed = () => !!(window.LHSync && window.LHSync.ready && session && session.uid && session.role === 'landlord');
  const memberOn = () => !!(window.LHSync && window.LHSync.ready && session && session.member && window.LHSync.status !== 'off');
  const syncOn = () => memberOn() || (syncAllowed() && cloudPref().uid === session.uid && window.LHSync.status !== 'off');
  let renderSoon = null;
  // A change arrived from another device: keep it on this device and redraw the screen
  // (after the person finishes typing, so a box they're filling in isn't wiped).
  function onRemoteChange() {
    saveLocal();
    if (window.LHNative && window.LHNative.notify) scheduleRentNotes(); // paid on another device
    clearTimeout(renderSoon);
    renderSoon = setTimeout(function again() {
      const a = document.activeElement;
      if (a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { renderSoon = setTimeout(again, 800); return; }
      render();
    }, 120);
  }
  function startSync() {
    if (!syncAllowed()) return;
    setTimeout(() => topUpReceipts(), 1500);
    setTimeout(() => sendFiles(), 6000); // signed copies not online yet
    window.LHSync.start(session.uid, {
      get: () => state,
      changed: onRemoteChange,
      status: (st) => { syncStatus = st; loadingBar(st === 'connecting'); const el = document.getElementById('sync-status'); if (el) el.outerHTML = syncStatusHTML(); },
    });
  }
  /* Loading animation (styles.css "Loading"): the round logo with a turning ring. Full screen, or smaller
     inside a sheet. `text` may hold HTML the app wrote itself; anything typed by a person must be escaped. */
  function loaderHTML(title, text, inSheet) {
    return `<div class="loader${inSheet ? ' in-sheet' : ''}" role="status" aria-live="polite"><div class="loader-box"><div class="loader-badge"><div class="logo" aria-hidden="true"></div></div>${title ? `<h2>${title}</h2>` : ''}<p>${text}</p></div></div>`;
  }
  // The thin bar along the top while the app checks its online records (never longer than 20 seconds).
  let loadingBarTimer = null;
  function loadingBar(on) {
    document.body.classList.toggle('loading-data', !!on);
    clearTimeout(loadingBarTimer);
    if (on) loadingBarTimer = setTimeout(() => document.body.classList.remove('loading-data'), 20000);
  }
  function syncStatusHTML() {
    const s = window.LHSync ? window.LHSync.status : 'off';
    const t = { online: ['ok', 'Up to date'], sending: ['', 'Sending your changes…'], connecting: ['', 'Connecting…'], offline: ['warn', "Offline: changes are kept on this device and sent when you're back online"], error: ['warn', "Couldn't reach the online records. Changes are kept on this device."], off: ['', 'Off'] }[s] || ['', s];
    return `<span id="sync-status" class="sync-status ${t[0]}">${esc(t[1])}</span>`;
  }
  // Names and phone numbers only: no NRC, passport or TPIN anywhere. Returns true if it removed something.
  function stripIds(st) {
    const ID_FIELDS = ['nrc', 'nrcVerified', 'passport', 'tpin'];
    let removed = false;
    const clean = (o) => { if (o) ID_FIELDS.forEach((k) => { if (k in o) { delete o[k]; removed = true; } }); };
    clean(st.landlord);
    (st.tenants || []).forEach(clean);
    (st.caretakers || []).forEach(clean);
    return removed;
  }

  /* Text size: normal by default; older readers can choose Large or Extra large in More / Account. */
  const TS_KEY = 'landlordhub.textsize';
  const TEXT_SIZES = [['1', 'Normal'], ['1.15', 'Large'], ['1.3', 'Extra large']];
  function getTextSize() { try { return localStorage.getItem(TS_KEY) || '1'; } catch (e) { return '1'; } }
  function applyTextSize(v) { document.documentElement.style.setProperty('--ts', v); }
  applyTextSize(getTextSize());
  function textSizeCard() {
    const cur = getTextSize();
    return `<section class="section"><div class="section-head"><h2>Text size</h2></div>
      <div class="card pad"><div class="ts-options" role="radiogroup" aria-label="Text size">
        ${TEXT_SIZES.map(([v, l], i) => `<button type="button" class="ts-option${v === cur ? ' active' : ''}" role="radio" aria-checked="${v === cur}" data-action="textSize" data-v="${v}"><span class="ts-a" style="font-size:${18 + i * 5}px">A</span>${l}</button>`).join('')}
      </div><p class="muted small mt-s">Changes the size of words everywhere in the app.</p></div></section>${themeCard()}`;
  }
  /* Light or dark look: Light by default. Dark, or Same as phone (which follows the phone's own setting,
     even when it switches), can be chosen in Settings; the choice stays on this phone. */
  const THEME_KEY = 'landlordhub.theme';
  const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as phone']];
  function getTheme() { try { const v = localStorage.getItem(THEME_KEY); return v === 'dark' || v === 'system' ? v : 'light'; } catch (e) { return 'light'; } }
  const phoneDark = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme(v) {
    const dark = v === 'dark' || (v === 'system' && phoneDark && phoneDark.matches);
    if (dark) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme');
  }
  applyTheme(getTheme());
  if (phoneDark) { const follow = () => { if (getTheme() === 'system') applyTheme('system'); }; phoneDark.addEventListener ? phoneDark.addEventListener('change', follow) : phoneDark.addListener(follow); }
  function themeCard() {
    const cur = getTheme();
    return `<section class="section"><div class="section-head"><h2>Look</h2></div>
      <div class="card pad"><div class="ts-options" role="radiogroup" aria-label="Light or dark">
        ${THEMES.map(([v, l]) => `<button type="button" class="ts-option${v === cur ? ' active' : ''}" role="radio" aria-checked="${v === cur}" data-action="theme" data-v="${v}"><span class="theme-swatch ${v}" aria-hidden="true"></span>${l}</button>`).join('')}
      </div><p class="muted small mt-s">Light is the usual look. Dark is easier on the eyes at night. Same as phone follows your phone's light or dark setting.</p></div></section>`;
  }
  function saveSession() { try { session ? localStorage.setItem(SKEY, JSON.stringify(session)) : localStorage.removeItem(SKEY); } catch (e) {} }

  /* ---------- Helpers ---------- */
  const T = () => LH.today();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const byId = (arr, id) => arr.find((x) => x.id === id);
  const activeTenants = () => state.tenants.filter((t) => !t.ended);
  // A space or property that is gone (deleted, or not on this phone) still needs something to show.
  const NO_PROP = { id: '', name: 'Past property', area: '', kind: 'flats' };
  const unitOf = (t) => { const u = t && byId(state.units, t.unitId); if (u) return u; const tn = t && LH.currentTenancy(state, t); return (tn && LH.spaceOf(state, tn)) || { id: '', propertyId: (tn && tn.propertyId) || '', label: 'Past home', rent: 0, service: 0, period: 'month' }; };
  const propOf = (u) => byId(state.properties, (u && u.propertyId) || '') || NO_PROP;
  const tenantName = (id) => (byId(state.tenants, id) || { name: 'A past tenant' }).name;
  // Where a payment belongs: the home the tenant had then, not the one they have now.
  const placeOfPayment = (p) => { const tn = byId(state.tenancies || [], p.tenancyId || ''); return (tn && LH.spaceOf(state, tn)) || unitOf(byId(state.tenants, p.tenantId)); };
  // Properties still in use. A deleted property whose past tenants have rent records is kept, marked
  // deleted, so reports and tax totals stay right; it just no longer shows in lists or choices.
  const liveProps = () => state.properties.filter((p) => !p.deleted);
  // The rent in force today, and a booked change (e.g. "K6,050 from 1 Dec") for showing next to it.
  const rateNow = (u) => LH.rateAt(u, T());
  const rateNext = (u) => { const c = LH.nextRate(u, T()); return c ? ` · ${money(c.rent)} from ${fmtDay(parse(c.from))}` : ''; };
  // The three groups on the Properties tab.
  const propGroup = (p) => (p.kind === 'boarding' ? 'boarding' : p.kind === 'shops' ? 'shops' : 'homes');
  const tenantIn = (u) => {
    const tn = (state.tenancies || []).find((x) => x.unitId === u.id && !x.moveOut);
    return tn ? state.tenants.find((t) => t.id === tn.tenantId) : state.tenants.find((t) => t.unitId === u.id && !t.ended && !t.tenancyId);
  };
  const pastTenants = () => state.tenants.filter((t) => t.ended);
  // Rooms of a property (in the order they were added) and the spaces in a room.
  const roomsOf = (pid) => (state.rooms || []).filter((r) => r.propertyId === pid);
  const unitsIn = (room) => state.units.filter((u) => u.roomId === room.id).sort((a, b) => (a.spaceNo || 0) - (b.spaceNo || 0));
  // What a space is called inside its room: "Bed 2", "Space 1" (or the part of its name after the room).
  const spaceName = (u, room) => (u.label.startsWith(room.name + ' · ') ? u.label.slice(room.name.length + 3) : u.label);
  // Default names for new rooms and spaces, by kind of property.
  const roomWord = (p) => ({ shops: 'Shop', boarding: 'Room', flats: 'Flat', house: 'House' }[p.kind] || 'Room');
  const spaceWord = (p) => (p.kind === 'boarding' ? 'Bed' : 'Space');
  // Flats, houses and shops are let to one tenant each: no "people per room" question.
  const oneEach = (p) => ['flats', 'house', 'shops'].includes(p.kind);
  // "shop" / "shops", or "flat or house" / "flats or houses".
  const placeWord = (p, n) => (p.kind === 'shops' ? (n === 1 ? 'shop' : 'shops') : n === 1 ? 'flat or house' : 'flats or houses');
  const acct = (t) => LH.account(state, t, T());
  const first = (name) => name.split(' ')[0];
  const initials = (name) => String(name || '').replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).map((s) => s[0] || '').slice(0, 2).join('').toUpperCase();
  const where = (t) => { const u = unitOf(t); return `${u.label} · ${propOf(u).name}`; };
  const me = () => session.role === 'landlord' ? state.landlord
    : session.role === 'tenant' ? byId(state.tenants, session.id) : byId(state.caretakers, session.id);
  const perLabel = (u) => (u.period === 'term' ? 'term' : 'month');
  // What one payment covers for this tenant: 'month', '3 months', 'term'.
  const perWord = (t) => { const u = unitOf(t); if (u.period === 'term') return 'term'; const n = LH.every(t, u); return n === 1 ? 'month' : `${n} months`; };
  const howOften = (t) => { const w = perWord(t); return w === 'month' ? 'Every month' : w === 'term' ? 'Every term' : `Every ${w}`; };
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

  const STATUS = { paid: 'Paid', partial: 'Part paid', overdue: 'Late', due: 'Due' };
  const pill = (a) => `<span class="pill ${a.status}">${a.status === 'due' ? 'Due ' + fmtDay(a.dueDate) : STATUS[a.status]}</span>`;
  function statusLine(a) {
    if (a.status === 'paid') return a.aheadUntil ? `Paid up to ${a.aheadUntil}` : `Next due ${fmtDay(a.dueDate)}`;
    if (a.status === 'overdue') return `${money(a.overdue)} · ${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late`;
    if (a.status === 'partial') return `${money(a.nextAmount)} left · ${a.daysLate ? `${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late` : 'due ' + fmtDay(a.dueDate)}`;
    const d = LH.daysBetween(T(), a.dueDate);
    return `${money(a.balance)} due ${d === 0 ? 'today' : 'in ' + d + ' day' + (d === 1 ? '' : 's')}`;
  }

  /* ---------- Icons (hand-drawn set, 24px grid) ---------- */
  const ICONS = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><path d="M16 4.7a3.5 3.5 0 0 1 0 6.6"/><path d="M18.2 14.8c1.8.7 3 2.4 3.3 5.2"/>',
    building: '<rect x="4" y="3" width="11" height="18" rx="1"/><path d="M15 9h4a1 1 0 0 1 1 1v11"/><path d="M8 7h3M8 11h3M8 15h3"/><path d="M2 21h20"/>',
    notice: '<path d="M4 10v4a1 1 0 0 0 1 1h2l6 4.5v-15L7 9H5a1 1 0 0 0-1 1z"/><path d="M16.5 9a4 4 0 0 1 0 6"/><path d="M19 6.5a7.5 7.5 0 0 1 0 11"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    chev: '<path d="m9.5 6 6 6-6 6"/>',
    back: '<path d="m14.5 6-6 6 6 6"/>',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
    phone: '<path d="M5.2 4h3.3l1.6 4-2.1 1.3a10.8 10.8 0 0 0 6.7 6.7l1.3-2.1 4 1.6v3.3a1.6 1.6 0 0 1-1.7 1.6C10.6 19.9 4.1 13.4 3.6 5.7A1.6 1.6 0 0 1 5.2 4z"/>',
    chat: '<path d="M4.5 19.5 6 15.6A7.8 7.8 0 1 1 9 18.6z"/>',
    sms: '<rect x="3.5" y="5" width="17" height="12" rx="2"/><path d="M8 21l3-4"/><path d="M8 10h8M8 13h5"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    tool: '<path d="M14.7 6.3a4 4 0 0 0 5 5l-8.9 8.9a2.1 2.1 0 0 1-3-3z"/><path d="M14.7 6.3 17 4l3 3-2.3 2.3"/>',
    wallet: '<path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-3"/><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v2.5"/><path d="M4 7.5h15a1 1 0 0 1 1 1V12"/><path d="M15.5 12H21v4h-5.5a2 2 0 0 1 0-4z"/>',
    cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v5M18 9.5v5"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    chart: '<path d="M4 4v16h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    shield: '<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    download: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 19.5h14"/>',
    logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="m10 16-4-4 4-4"/><path d="M6 12h10"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c.8-3.8 4-6 8-6s7.2 2.2 8 6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5"/>',
    door: '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3.5 21h17"/><path d="M14.5 12h.01"/>',
    send: '<path d="M20.5 3.5 3.5 10.5l7 2.5 2.5 7z"/><path d="m10.5 13 4-4"/>',
    file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="M10 12h5M10 16h5"/>',
    offline: '<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.8a10 10 0 0 1 4.5-2.5M14.8 10.4A10 10 0 0 1 19 12.8"/><path d="M12 20h.01"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
    swap: '<path d="M4 8h14l-3.5-3.5"/><path d="M20 16H6l3.5 3.5"/>',
    camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  };
  const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const houseMark = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11 12 4.5l8 6.5"/><path d="M6.5 9.5V19h11V9.5"/><path d="M10.5 19v-4h3v4"/></svg>';

  /* ---------- Toast, sheets ---------- */
  let toastTimer;
  // toast(msg, undoFn): with undoFn, shows an Undo button for a few seconds, so nothing is lost by a mis-tap.
  let undoFn = null;
  function toast(msg, undo) {
    undoFn = typeof undo === 'function' ? undo : null;
    toastEl.innerHTML = `${icon('check', 'sm')}<span>${esc(msg)}</span>${undoFn ? '<button class="toast-undo" data-action="undo">Undo</button>' : ''}`;
    toastEl.classList.toggle('has-undo', !!undoFn);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.classList.remove('show'); undoFn = null; }, undoFn ? 6000 : 2600);
  }
  let lastFocus = null;
  function openSheet(html) {
    lastFocus = document.activeElement;
    sheetRoot.innerHTML = `<div class="sheet-backdrop" data-action="closeSheet"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    sheetRoot.classList.add('open');
    requestAnimationFrame(() => requestAnimationFrame(() => sheetRoot.classList.add('show')));
    const f = sheetRoot.querySelector('[autofocus]');
    if (f && matchMedia('(min-width: 700px)').matches) setTimeout(() => f.focus(), 60);
  }
  function setSheet(html) { const s = sheetRoot.querySelector('.sheet'); if (s) s.innerHTML = html; else openSheet(html); }
  function closeSheet() {
    // A payment just came in: once the sheet has slid away, show the money going into "Received".
    if (moneyIn) { const m = moneyIn; moneyIn = null; setTimeout(() => moneyToReceived(m), 380); }
    sheetRoot.classList.remove('show');
    setTimeout(() => { if (!sheetRoot.classList.contains('show')) { sheetRoot.innerHTML = ''; sheetRoot.classList.remove('open'); } }, 380);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  const sheetHead = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn plain" data-action="closeSheet" aria-label="Close">${icon('x')}</button></div>`;

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- PIN lock ----------
     Asked when the app opens, and when it comes back after 5 minutes away. Only a salted hash of the PIN is kept.
     It keeps other people using this phone out of the app; it does not encrypt the records. */
  const PIN = 'landlordhub.pin', PIN_TRIES = 'landlordhub.pintries', LOCK_AFTER = 5 * 6e4;
  const pinReady = !!(window.crypto && window.crypto.subtle && window.TextEncoder);
  const getPin = () => { try { const v = JSON.parse(lsGet(PIN)); return pinReady && v && v.hash && v.salt ? v : null; } catch (e) { return null; } };
  const clearPin = () => { lsSet(PIN, null); lsSet(PIN_TRIES, null); };
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  async function pinHash(pin, salt, rounds) {
    const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: rounds }, key, 256));
  }
  const pinField = (name, label) => `<label class="field"><span class="label">${label}</span><input class="input otp" name="${name}" type="password" inputmode="numeric" autocomplete="off" maxlength="4" pattern="[0-9]{4}" required placeholder="••••"></label>`;
  const pinFields = () => pinField('pin', 'New 4-digit PIN') + pinField('pin2', 'Type it again');
  async function savePin(f) {
    const pin = String(f.get('pin') || '');
    if (!/^\d{4}$/.test(pin)) { toast('A PIN is 4 numbers'); return false; }
    if (pin !== f.get('pin2')) { toast("The two PINs don't match. Type them again."); return false; }
    if (/^(\d)\1+$/.test(pin) || pin === '1234' || pin === '4321') { toast('That PIN is too easy to guess. Choose another one.'); return false; }
    const b = new Uint8Array(16); crypto.getRandomValues(b); const salt = hex(b);
    lsSet(PIN, JSON.stringify({ salt, rounds: 150000, hash: await pinHash(pin, salt, 150000) })); lsSet(PIN_TRIES, null);
    return true;
  }
  // After 5 wrong tries: wait 30 seconds, then twice as long after each further wrong one (an hour at most).
  let pinWhy = '', pinBusy = false;
  async function checkPin(pin) {
    const p = getPin(); if (!p) return true;
    if (pinBusy) return false;
    let tries = {}; try { tries = JSON.parse(lsGet(PIN_TRIES)) || {}; } catch (e) {}
    const wait = Math.min(36e5, (tries.until || 0) - Date.now());
    if (wait > 0) { pinWhy = `Too many wrong tries. Wait ${wait > 9e4 ? Math.ceil(wait / 6e4) + ' minutes' : Math.ceil(wait / 1000) + ' seconds'}.`; toast(pinWhy); return false; }
    pinBusy = true;
    let ok = false; try { ok = (await pinHash(String(pin || ''), p.salt, p.rounds)) === p.hash; } finally { pinBusy = false; }
    if (ok) { lsSet(PIN_TRIES, null); pinWhy = ''; return true; }
    const n = (tries.n || 0) + 1;
    lsSet(PIN_TRIES, JSON.stringify({ n, until: n >= 5 ? Date.now() + Math.min(36e5, 3e4 * Math.pow(2, n - 5)) : 0 }));
    pinWhy = n >= 5 ? 'Too many wrong tries. Wait a little, then try again.' : 'That PIN is not right. Try again.';
    if (!document.getElementById('lock')) toast(pinWhy);
    return false;
  }
  function showLock(step) {
    let el = document.getElementById('lock');
    if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
    document.body.classList.add('locked'); app.inert = true; sheetRoot.inert = true;
    const logo = '<div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>';
    const back = '<button class="btn ghost block mt-s" type="button" data-action="pinBack">Back</button>';
    el.innerHTML = `<div class="auth"><div class="auth-box">${logo}${step === 'code'
      ? `<h1>Enter your code</h1><p class="lede">We sent a 6-digit code by SMS to ${LH.prettyPhone(session.phone)}.</p><form data-form="unlockCode"><label class="field"><span class="sr">One-time code</span><input class="input otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required placeholder="••••••"></label><button class="btn primary block lg" type="submit">Open</button></form>${back}`
      : step === 'erase' ? `<h1>Forgot your PIN?</h1><p class="lede">You didn't sign in with a phone number, so there is no other way to check it's you. You can only erase the records on this phone and start again. This can't be undone.</p><button class="btn danger block lg" data-action="pinErase">Erase and start again</button>${back}`
      : `<h1>Enter your PIN</h1><form data-form="unlock"><label class="field"><span class="sr">4-digit PIN</span><input class="input otp" name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" pattern="[0-9]{4}" required placeholder="••••"></label><button class="btn primary block lg" type="submit">Open</button></form><button class="btn ghost block mt-s" type="button" data-action="pinForgot">Forgot PIN?</button>`}<p class="small lock-say" id="lock-say" role="alert"></p></div></div>`;
    const f = el.querySelector('input'); if (f) setTimeout(() => f.focus(), 60);
  }
  const lockSay = (m) => { const el = document.getElementById('lock-say'); if (el) el.textContent = m || pinWhy; };
  function unlock() { const el = document.getElementById('lock'); if (el) el.remove(); document.body.classList.remove('locked'); app.inert = false; sheetRoot.inert = false; pinWhy = ''; }
  let awaySince = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { awaySince = Date.now(); return; }
    if (session && getPin() && awaySince && Date.now() - awaySince > LOCK_AFTER && !document.getElementById('lock')) showLock();
  });

  /* ---------- Routing & shell ---------- */
  const NAV = {
    landlord: [['home', 'Home', 'home'], ['tenants', 'Tenants', 'users'], ['properties', 'Properties', 'building'], ['notices', 'Notices', 'notice'], ['more', 'More', 'more']],
    tenant: [['home', 'Home', 'home'], ['receipts', 'Receipts', 'receipt'], ['notices', 'Notices', 'notice'], ['requests', 'Repairs', 'tool'], ['account', 'Account', 'user']],
    caretaker: [['home', 'Home', 'home'], ['tenants', 'Tenants', 'users'], ['requests', 'Repairs', 'tool'], ['activity', 'Activity', 'clock'], ['account', 'Account', 'user']],
  };
  const route = () => (location.hash.replace(/^#\/?/, '') || 'home').split('/');
  const go = (p) => { location.hash = '#/' + p; };

  // The account / "More" page moves out of the bottom bar and into the avatar at the top right.
  const TOP_ROUTE = { landlord: 'more', tenant: 'account', caretaker: 'account' };

  function shell(content, active) {
    const nav = NAV[session.role];
    const who = me();
    const top = TOP_ROUTE[session.role];
    const roleName = { landlord: 'Landlord', tenant: 'Tenant', caretaker: 'Caretaker' }[session.role];
    const unread = unseenCount();
    const badge = unread ? `<span class="top-badge num">${unread > 9 ? '9+' : unread}</span>` : '';
    const bellLabel = `Notifications${unread ? `, ${unread} new` : ''}`;
    const link = ([r, label, ic], cls) => `<a href="#/${r}" class="${cls}${active === r ? ' active' : ''}"${active === r ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
    return `<div class="layout">
      <header class="topbar">
        <a href="#/home" class="logo topbar-logo" aria-label="Landlord Hub, home"></a>
        <div class="topbar-actions">
          <button class="top-btn" data-action="notifications" aria-label="${bellLabel}">${icon('bell')}${badge}</button>
          <a href="#/${top}" class="top-avatar${active === top ? ' active' : ''}" aria-label="${session.role === 'landlord' ? 'More and settings' : 'Your account'}">${initials(who.name)}</a>
        </div>
      </header>
      <aside class="sidenav">
        <a href="#/home" class="logo side-logo" aria-label="Landlord Hub, home"></a>
        ${nav.map((n) => link(n, 'side-link')).join('')}
        <button class="side-link" data-action="notifications" aria-label="${bellLabel}">${icon('bell')}<span>Notifications</span>${unread ? `<span class="side-count num">${unread}</span>` : ''}</button>
        <div class="side-foot"><span class="avatar">${initials(who.name)}</span><div class="grow" style="min-width:0"><div style="font-weight:600;font-size:14px">${esc(who.name)}</div><div class="small muted">${roleName}</div></div></div>
      </aside>
      <main class="main" id="main">${navigator.onLine ? '' : offlineBar()}${content}</main>
      <nav class="tabbar" aria-label="Main">${nav.filter((n) => n[0] !== top).map((n) => link(n, 'tab')).join('')}</nav>
      ${session.role === 'landlord' && active !== 'helper' && route()[0] !== 'helper' ? `<button class="hubbot-fab" data-action="hubbot" aria-label="Hub Assistant: quick actions">${hubbotLogo(36)}<span class="hubbot-fab-label">Hub Assistant</span></button>` : ''}
    </div>`;
  }

  /* ---------- Notifications ---------- */
  // Built from live data each time, so they clear themselves once the problem is sorted.
  function notifications() {
    const out = [];
    const add = (id, ic, title, meta, href, tone = '') => out.push({ id, ic, title, meta, href, tone });
    const late = (pool) => pool.map((t) => ({ t, a: acct(t) })).filter((s) => s.a.balance > 0 && s.a.daysLate > 0).sort((x, y) => y.a.daysLate - x.a.daysLate);
    if (session.role === 'landlord') {
      state.payments.filter((p) => p.status === 'pending').forEach((p) => {
        const t = byId(state.tenants, p.tenantId);
        add('pay:' + p.id, 'wallet', `Confirm ${money(p.amount)} from ${t ? t.name : 'a past tenant'}`, `${p.method} · they say they've paid`, 'home');
      });
      late(activeTenants()).forEach(({ t, a }) => add(`late:${t.id}:${iso(a.dueDate)}`, 'clock', `${t.name} is ${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late`, `${money(a.overdue)} late · ${where(t)}`, 'tenant/' + t.id, 'warn'));
      state.requests.filter((r) => r.status === 'open').forEach((r) => {
        const t = byId(state.tenants, r.tenantId);
        add('req:' + r.id, 'tool', `New repair: ${r.category}`, `${t ? t.name + ' · ' : ''}${fmtDay(parse(r.date))}`, 'requests');
      });
      newFromTenants().forEach((m) => {
        const t = byId(state.tenants, m.tenantId); if (!t) return;
        const n = m.about && m.about !== 'rent' ? byId(state.notices, m.about) : null;
        add('msg:' + m.id, 'chat', `${t.name}: ${snippet(m.text, 60)}`, m.promise ? `Will pay on ${fmtDay(parse(m.promise))}` : n ? `Reply to “${n.title}”` : `Message · ${fmtDay(parse(m.date))}`, 'tenant/' + t.id);
      });
      awaitingDocs().forEach((d) => add('doc:' + d.id, 'file', `Awaiting signed copy: ${d.title}`, `${d.to.name} · made ${fmtDay(parse(d.date))}`, 'document/' + d.id));
    } else if (session.role === 'caretaker') {
      late(careTenants()).forEach(({ t, a }) => add(`late:${t.id}:${iso(a.dueDate)}`, 'clock', `${t.name} is ${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late`, `${money(a.overdue)} late · ${where(t)}`, 'tenants', 'warn'));
    } else {
      const t = myTenant(), a = acct(t);
      if (a.balance > 0 && a.daysLate > 0) add('owe:' + iso(a.dueDate), 'clock', `Your rent is ${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late`, `${money(a.overdue)} to pay`, 'home', 'warn');
      else if (a.nextAmount > 0 && !t.ended) { const d = LH.daysBetween(T(), a.dueDate); if (d >= 0 && d <= remindAhead()) add('due:' + iso(a.dueDate), 'clock', `Rent due ${d === 0 ? 'today' : 'in ' + d + ' day' + (d === 1 ? '' : 's')}`, `${money(a.nextAmount)} · ${fmtDay(a.dueDate)}`, 'home'); }
      state.payments.filter((p) => p.tenantId === t.id && p.status === 'pending').forEach((p) => add('pend:' + p.id, 'wallet', `${money(p.amount)} waiting to be confirmed`, `${first(state.landlord.name)} will check it soon`, 'home'));
      const since = iso(LH.addDays(T(), -30));
      myNotices(t).filter((n) => n.date >= since).forEach((n) => add('notice:' + n.id, 'notice', n.title, `Notice · ${fmtDay(parse(n.date))}`, 'notices'));
      state.requests.filter((r) => r.tenantId === t.id && r.status !== 'open').forEach((r) => add(`req:${r.id}:${r.status}`, 'tool', `${r.category} repair: ${r.status === 'done' ? 'done' : 'in progress'}`, fmtDay(parse(r.date)), 'requests'));
      newFromLandlord(t.id).forEach((m) => add('lmsg:' + m.id, 'chat', `${first(state.landlord.name)}: ${snippet(m.text, 60)}`, `Message · ${fmtDay(parse(m.date))}`, 'home'));
    }
    return out;
  }
  const SEEN_KEY = 'landlordhub.seen';
  const seenKey = () => `${session.role}:${session.id || ''}`;
  function getSeen() { try { return (JSON.parse(localStorage.getItem(SEEN_KEY)) || {})[seenKey()] || []; } catch (e) { return []; } }
  function setSeen(ids) {
    try { const all = JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; all[seenKey()] = ids; localStorage.setItem(SEEN_KEY, JSON.stringify(all)); } catch (e) {}
  }
  function unseenCount() { const seen = new Set(getSeen()); return notifications().filter((n) => !seen.has(n.id)).length; }
  function notificationsSheet() {
    const list = notifications(), seen = new Set(getSeen());
    openSheet(`${sheetHead('Notifications')}
      <div class="list">${list.map((n) => `<a class="row" href="#/${esc(n.href)}" data-action="closeSheet">
        <span class="tile ${n.tone}">${icon(n.ic)}</span>
        <div class="grow"><div class="title">${esc(n.title)}</div><div class="meta">${esc(n.meta)}</div></div>
        ${seen.has(n.id) ? icon('chev', 'sm faint') : '<span class="unread-dot" aria-label="New"></span>'}
      </a>`).join('') || `<div class="empty">${icon('check')}<div>You're all caught up.</div></div>`}</div>`);
    setSeen(list.map((n) => n.id));
    document.querySelectorAll('.top-badge, .side-count').forEach((el) => el.remove());
    document.querySelectorAll('[data-action="notifications"]').forEach((el) => el.setAttribute('aria-label', 'Notifications'));
  }
  const offlineBar = () => `<div class="banner offline" id="offline">${icon('offline', 'sm')}<span>You're offline. Changes are saved on this phone.</span></div>`;

  function head(title, o = {}) {
    return `<header class="page-head">
      ${o.back ? `<a class="icon-btn" href="#/${o.back}" aria-label="Back">${icon('back')}</a>` : ''}
      <div class="grow"><h1>${esc(title)}</h1>${o.sub ? `<div class="sub">${o.sub}</div>` : ''}</div>
      ${o.action || ''}
    </header>`;
  }

  let lastRoute = '';
  function render() {
    const [a, b] = route();
    // An invite link opens the join screen for the tenant, whoever is signed in on this phone.
    if (a === 'join' && b) { app.innerHTML = joinView(b); lastRoute = location.hash; return; }
    if (a === 'j' && b) { app.innerHTML = shortJoinView(b.toUpperCase()); lastRoute = location.hash; return; }
    // A pay link (from a rent reminder) opens the tenant's pay page, whoever is signed in, or nobody.
    if (a === 'pay' && b) {
      // Signal coming and going redraws the screen: never wipe what the tenant has already pasted.
      const open = app.querySelector('form[data-form=payLink]');
      if (open && open.dataset.code === b && payPages[b] && payPages[b].data && !payPages[b].sent) return;
      app.innerHTML = payView(b); lastRoute = location.hash; return; }
    if (!session) { app.innerHTML = loginView(); return; }
    if (session.member && !me()) {
      app.innerHTML = `<div class="auth"><div class="auth-box"><div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div><h1>Nothing to show yet</h1><p class="lede">${session.role === 'tenant' ? "Your landlord's records don't list you as a tenant at the moment." : "You're not a caretaker for any property at the moment."} If that's wrong, ask your landlord to check your phone number.</p><button class="btn block mt" data-action="logout">Log out</button></div></div>`;
      return;
    }
    noteArrivals();
    const views = { landlord: L, tenant: TN, caretaker: C }[session.role];
    const view = views[a] || views.home;
    const active = NAV[session.role].some((n) => n[0] === a) ? a : ({ tenant: 'tenants', property: 'properties', collections: 'home', payments: 'home', reports: 'more', requests: 'more', caretakers: 'more', documents: 'more', document: 'more', reminders: TOP_ROUTE[session.role], activity: session.role === 'landlord' ? 'more' : 'activity', privacy: 'more', messages: 'more', helper: 'home', reference: session.role === 'landlord' ? 'tenants' : 'home' }[a] || 'home');
    app.innerHTML = shell(view(b), active);
    const r = location.hash;
    if (r !== lastRoute) {
      const prev = lastRoute; lastRoute = r;
      window.scrollTo(0, 0);
      if (prev) pageTransition(prev, r);
    }
    setupCollapse();
  }

  /* Page changes slide, so it's always clear where you went:
     going deeper (Home → Payments → a tenant) slides in from the right, going back slides in
     from the left, and switching between bottom tabs rises gently from below. */
  function routeDepth(h) {
    const [a, b] = h.replace(/^#\/?/, '').split('/');
    if (!a || a === 'home') return 0;
    const isTab = NAV[session.role].some((n) => n[0] === a) || a === TOP_ROUTE[session.role];
    return (isTab ? 1 : 2) + (b ? 1 : 0);
  }
  function pageTransition(from, to) {
    const main = document.getElementById('main');
    if (!main || !main.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const d1 = routeDepth(from), d2 = routeDepth(to);
    const start = d2 > d1 ? 'translateX(56px)' : d2 < d1 ? 'translateX(-56px)' : 'translateY(22px)';
    main.animate([{ transform: start, opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  /* ---------- Summary cards that shrink into the top-right corner ----------
     On phones, as the page scrolls up the whole block of cards (same 2×2 arrangement)
     shrinks and glides into the top-right corner, just under the top bar, and stays there.
     As it gets small, each card swaps to a bigger short label so it stays readable.
     Tap the small block to go back to the top. */
  // Smoothness: the block is pinned with CSS `position: sticky`, so the browser holds it in the corner
  // on its own; script only changes its size while it is shrinking. Once fully shrunk nothing is
  // updated at all, so it sits perfectly still however you scroll, until you come back up.
  const SHRINK_TO = 0.5;    // final size: half
  const SHRINK_EXTRA = 140; // px of scrolling after reaching the corner while it finishes shrinking
  const wide = matchMedia('(min-width: 900px)');
  let collapse = null, ticking = false;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ease = (t) => t * t * (3 - 2 * t); // gentle start and finish
  function setupCollapse() {
    collapse = null;
    const stats = app.querySelector('.stats[data-collapse]');
    const bar = app.querySelector('.topbar');
    if (!stats || !bar) return;
    stats.querySelectorAll('.stat').forEach((c) => {
      c.insertAdjacentHTML('beforeend', `<div class="compact" aria-hidden="true"><span class="c-label">${esc(c.dataset.short || '')}</span><span class="c-value num">${esc(c.querySelector('.value').textContent)}</span></div>`);
    });
    // A zero-height marker just before the block tells us where it sits in the page, even while it's stuck.
    const anchor = document.createElement('div');
    stats.before(anchor);
    stats.addEventListener('click', () => { if (stats.classList.contains('docked')) window.scrollTo({ top: 0, behavior: 'smooth' }); });
    collapse = { stats, bar, anchor, last: -1 };
    measureCollapse();
  }
  // Where the phone's browser supports scroll-linked CSS animations (recent Chrome / Android, Safari 26+),
  // the shrink and fades run on the graphics chip in lockstep with your finger, with no script per frame.
  // Older browsers fall back to the script below.
  const NATIVE = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()'));
  function measureCollapse() {
    const c = collapse;
    if (!c) return;
    c.off = wide.matches;
    const dockTop = c.bar.offsetHeight + 10;
    c.stats.style.top = c.off ? '' : `${dockTop}px`;
    const marginTop = parseFloat(getComputedStyle(c.stats).marginTop) || 0;
    const top = c.stats.style.transform; c.stats.style.transform = '';
    const natural = c.anchor.getBoundingClientRect().top + window.scrollY + marginTop; // page position of the block
    c.stats.style.transform = top;
    c.end = Math.max(1, natural - dockTop) + SHRINK_EXTRA; // scroll position where it's fully shrunk
    c.stats.style.setProperty('--end', `${Math.round(c.end)}px`);
    c.stats.classList.toggle('sda', NATIVE && !c.off);
    c.last = -1;
    updateCollapse();
  }
  function updateCollapse() {
    const c = collapse;
    if (!c || !c.stats.isConnected) return;
    const s = c.stats;
    const p = c.off ? 0 : clamp01(window.scrollY / c.end); // 0 = full size, 1 = fully shrunk
    if (p === c.last) return; // nothing changed (e.g. already docked): leave it completely alone
    if (NATIVE && !c.off) { c.last = p; s.classList.toggle('docked', p === 1); return; } // CSS does the animating
    c.last = p;
    const e = ease(p);
    s.style.transform = p ? `scale(${(1 - (1 - SHRINK_TO) * e).toFixed(4)})` : '';
    s.style.setProperty('--p', e.toFixed(3));
    // Part-way through, the full card text fades out, then the short, larger version fades in (never both at once).
    s.style.setProperty('--f', (1 - clamp01((e - 0.25) / 0.2)).toFixed(3));
    s.style.setProperty('--c', clamp01((e - 0.47) / 0.2).toFixed(3));
    s.classList.toggle('docked', p === 1);
  }
  // Scroll events already arrive once per frame, so update straight away rather than a frame later.
  window.addEventListener('scroll', () => updateCollapse(), { passive: true });
  window.addEventListener('resize', () => measureCollapse());

  /* ---------- Shared numbers ---------- */
  // Every tenant counts, past ones too, at every home they had; with a property, only that property's rent.
  // The figures themselves are worked out in core.js and checked in tests/money.test.js.
  const monthStats = (y, m, propertyId) => LH.monthStats(state, y, m, T(), propertyId);
  // Who has not paid: rent past its due day still unpaid, past tenants who left owing included.
  // → [{ t, a, past }], the longest late first.
  const lateList = () => LH.lateTenants(state, T());
  const deductionsIn = (y, m) => (state.deductions || []).filter((d) => { const x = parse(d.date); return x.getFullYear() === y && (m === undefined || x.getMonth() === m); });

  // Three bars per month: expected (grey), received (accent) and deductions (dark neutral).
  function chart(months) {
    const W = 320, H = 132, base = 112, max = Math.max(1, ...months.map((x) => Math.max(x.expected, x.received, x.deductions || 0)));
    const gw = W / months.length;
    const bw = Math.max(4, Math.min(10, (gw - 8) / 3)), gap = bw > 6 ? 1.5 : 1;
    const bars = months.map((x, i) => {
      const cx = i * gw + gw / 2, left = cx - (bw * 3 + gap * 2) / 2;
      const bar = (cls, v, k) => { const h = (v / max) * 96; return `<rect class="${cls}" x="${(left + k * (bw + gap)).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" rx="${Math.min(2.5, bw / 3).toFixed(1)}"/>`; };
      return `<g><title>${x.label}: ${money(x.expected)} expected, ${money(x.received)} received, ${money(x.deductions || 0)} deducted</title>
        ${bar('exp', x.expected, 0)}${bar('rec', x.received, 1)}${bar('ded', x.deductions || 0, 2)}
        <text x="${cx}" y="${H - 4}" text-anchor="middle">${x.label}</text></g>`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rent expected, received and deducted for ${months.length} months">${bars}</svg>
      <div class="legend"><span><i style="background:var(--line-strong)"></i>Expected</span><span><i style="background:var(--accent)"></i>Received</span><span><i style="background:var(--deduct)"></i>Deductions</span></div>`;
  }
  function lastMonths(n) {
    const t = T(), out = [];
    for (let k = n - 1; k >= 0; k--) {
      const d = new Date(t.getFullYear(), t.getMonth() - k, 1);
      out.push({ label: LH.MONTHS[d.getMonth()], ...monthStats(d.getFullYear(), d.getMonth()) });
    }
    return out;
  }

  function tenantRow(t, o = {}) {
    const a = acct(t);
    return `<a class="row" href="#/${esc(o.href || 'tenant/' + t.id)}">
      <span class="avatar">${initials(t.name)}</span>
      <div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${o.meta || esc(where(t))}</div>${(() => { const pr = promiseOf(t); return pr ? `<div class="meta promise${pr.past ? ' past' : ''}">${esc(promiseText(pr))}</div>` : ''; })()}${isLinked(t) ? '' : '<div class="meta link-wait">Not on the app yet</div>'}</div>
      ${o.noEnd ? '' : `<div class="end">${pill(a)}<span class="small muted num">${a.status === 'paid' ? (a.aheadUntil ? 'to ' + a.aheadUntil : '') : money(a.balance)}</span></div>`}
    </a>`;
  }
  function paymentRow(p, o = {}) {
    const t = byId(state.tenants, p.tenantId), fix = p.kind === 'correction', fixed = !fix && LH.correctionOf(state, p.id);
    if (fix) return `<button class="row" data-action="receipt" data-id="${esc(p.id)}"><span class="tile neutral">${icon('edit')}</span><div class="grow"><div class="title">Correction${o.self ? '' : ' · ' + esc(t ? t.name : 'Tenant')}</div><div class="meta">Receipt ${esc(String(p.receipt || '').replace(/-C$/, ''))} · ${esc(p.reason || '')}</div></div><div class="end"><span class="amount" style="font-weight:700">${money(p.amount)}</span></div></button>`;
    return `<button class="row" data-action="receipt" data-id="${esc(p.id)}">
      <span class="tile neutral">${icon(p.method === 'Cash' ? 'cash' : 'wallet')}</span>
      <div class="grow"><div class="title">${o.self ? esc(p.method) : esc(t ? t.name : 'Tenant')}</div><div class="meta">${fmtDay(parse(p.date))} · ${o.self ? esc(p.receipt || '') : esc(p.method)}${p.by === 'caretaker' && !o.self ? ' · by ' + esc(first(p.byName)) : ''}</div>${o.receiptNo && p.receipt ? `<div class="meta">Receipt ${esc(p.receipt)}</div>` : ''}${fixed ? '<div class="meta link-wait">Corrected</div>' : ''}</div>
      <div class="end"><span class="amount" style="font-weight:700">${money(p.amount)}</span>${o.receiptNo ? '<span class="small" style="color:var(--accent);font-weight:650">View receipt</span>' : ''}</div>
    </button>`;
  }

  /* ---------- Messages: tenants can reply to their landlord ----------
     A tenant answers a notice or their rent reminder ("I'll pay on Friday") instead of phoning.
     The landlord sees it on the tenant's page, in Messages and in notifications, and can answer.
     Until records sync online (Phase 3), messages stay on the phone they were written on. */
  const messages = () => (state.messages = state.messages || []);
  const threadOf = (tid) => messages().filter((m) => m.tenantId === tid).sort((a, b) => a.at - b.at);
  const newFromTenants = () => messages().filter((m) => m.from === 'tenant' && !m.read);
  const newFromLandlord = (tid) => messages().filter((m) => m.tenantId === tid && m.from === 'landlord' && !m.read);
  const snippet = (text, n) => { const s = String(text || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const clockTime = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // The latest "I'll pay on …" day from a tenant who still owes rent (ignored once it's 2 weeks old).
  function promiseOf(t) {
    if (acct(t).balance <= 0) return null;
    const m = [...threadOf(t.id)].reverse().find((x) => x.from === 'tenant' && x.promise);
    if (!m || m.promise < iso(LH.addDays(T(), -14))) return null;
    return { date: parse(m.promise), past: m.promise < iso(T()) };
  }
  const promiseText = (pr) => (pr.past ? `Said they'd pay by ${fmtDay(pr.date)}` : `Will pay on ${LH.fmtLong(pr.date)}`);

  function bubble(m, viewer, withName) {
    const mine = m.from === viewer;
    const t = byId(state.tenants, m.tenantId);
    const n = m.about && m.about !== 'rent' ? byId(state.notices, m.about) : null;
    const tag = n ? `Re: ${n.title}` : m.about === 'rent' ? 'About rent' : '';
    const who = mine ? 'You' : m.from === 'landlord' ? first(state.landlord.name) : withName && t ? t.name : t ? first(t.name) : 'Tenant';
    return `<div class="bubble ${mine ? 'mine' : 'theirs'}">
      ${tag ? `<div class="bubble-tag">${esc(tag)}</div>` : ''}
      <div class="bubble-text">${linkText(m.text)}</div>
      ${m.promise ? `<div class="bubble-promise">${icon('clock', 'sm')}Will pay on ${esc(LH.fmtLong(parse(m.promise)))}</div>` : ''}
      <div class="bubble-meta">${esc(who)} · ${fmtDay(parse(m.date))}, ${clockTime(m.at)}</div>
    </div>`;
  }
  function threadHTML(tid, viewer, limit) {
    const list = threadOf(tid), shown = limit ? list.slice(-limit) : list;
    return `<div class="thread">${shown.map((m) => bubble(m, viewer)).join('')}</div>`;
  }

  // The "write a message" sheet, for a tenant (to their landlord) or a landlord (to a tenant).
  // about: 'rent', a notice id, or nothing for a general message.
  function messageSheet(tenantId, about) {
    const tenantSide = session.role === 'tenant';
    const t = byId(state.tenants, tenantId); if (!t) return;
    const n = about && about !== 'rent' ? byId(state.notices, about) : null;
    const to = tenantSide ? first(state.landlord.name) : first(t.name);
    const a = acct(t), owe = a.balance > 0;
    const day = (d) => `<button type="button" class="chip" data-action="pickPromise" data-date="${iso(d)}">${esc(LH.fmtLong(d))}</button>`;
    let promiseBlock = '';
    if (tenantSide && about === 'rent' && owe) {
      let fri = LH.addDays(T(), 1); while (fri.getDay() !== 5) fri = LH.addDays(fri, 1);
      let eom = new Date(T().getFullYear(), T().getMonth() + 1, 0);
      if (eom <= T()) eom = new Date(T().getFullYear(), T().getMonth() + 2, 0);
      const days = [LH.addDays(T(), 1), fri, eom].filter((d, i, arr) => arr.findIndex((x) => iso(x) === iso(d)) === i);
      promiseBlock = `<div class="field"><span class="label">When will you pay ${money(a.balance)}?</span>
          <div class="chips wrap">${days.map(day).join('')}</div>
          <label class="field mt-s" style="margin-bottom:0"><span class="small muted">Or choose a day</span><input class="input" type="date" name="promiseDate" min="${iso(LH.addDays(T(), 1))}" max="${iso(LH.addDays(T(), 90))}" data-input="promiseDate"></label></div>`;
    }
    const quick = tenantSide
      ? (n ? ['Noted, thank you.', 'I have a question: '] : about === 'rent' ? ["I've already paid you. ", 'Can we talk about my rent? '] : ['Hello, '])
      : ['Thank you. Your message has been noted.', 'Thank you. We will confirm once the payment has been received.', 'Kindly contact the management office at your earliest convenience.'];
    const earlier = n ? threadOf(t.id).filter((m) => m.about === n.id) : threadOf(t.id).slice(-3);
    openSheet(`${sheetHead(n ? `Reply to “${n.title}”` : `Message ${to}`)}
      ${earlier.length ? `<div class="thread mb">${earlier.map((m) => bubble(m, tenantSide ? 'tenant' : 'landlord')).join('')}</div>` : ''}
      <form data-form="sendMessage" autocomplete="off">
        <input type="hidden" name="tenant" value="${esc(t.id)}"><input type="hidden" name="about" value="${esc(about || '')}"><input type="hidden" name="promise" value="">
        ${promiseBlock}
        <div class="chips wrap" style="margin-bottom:10px">${quick.map((q) => `<button type="button" class="chip" data-action="quickText" data-text="${esc(q)}">${esc(q.trim().replace(/:$/, ''))}</button>`).join('')}</div>
        <label class="field"><span class="label">Your message</span><textarea class="input" name="text" rows="3" maxlength="500" required placeholder="${tenantSide ? `Write to ${esc(to)}…` : `Write to ${esc(to)}…`}"></textarea></label>
        <button class="btn primary block lg" type="submit">${icon('send', 'sm')}Send to ${esc(to)}</button>
        <button class="btn ghost block mt-s" type="button" data-action="messageWhatsApp" data-phone="${esc(tenantSide ? state.landlord.phone : t.phone)}">${icon('chat', 'sm')}Send by WhatsApp instead</button>
      </form>`);
  }

  /* ---------- Rent reference: a tenant's payment record, to show a future landlord ----------
     Built from the payments the landlord recorded or confirmed, so a tenant can't type it in.
     A future landlord checks it by calling the landlord named on it and quoting the code. */
  const plural = (word, n) => (n === 1 ? word : word + 's');
  function howLong(since) {
    const now = T();
    let m = (now.getFullYear() - since.getFullYear()) * 12 + now.getMonth() - since.getMonth();
    if (now.getDate() < since.getDate()) m--;
    m = Math.max(0, m);
    const y = Math.floor(m / 12), r = m % 12;
    if (!y) return r ? `${r} ${plural('month', r)}` : 'less than a month';
    return `${y} ${plural('year', y)}${r ? ` ${r} ${plural('month', r)}` : ''}`;
  }
  function referenceText(t) {
    const rec = LH.rentRecord(state, t, T()), a = acct(t), p = propOf(unitOf(t)), L0 = state.landlord;
    const code = LH.referenceCode(t, T());
    return `Rent reference ${code}

${t.name} has rented from ${L0.business || L0.name} in ${p.area || p.name} since ${LH.monthLabel(rec.since)} (${howLong(rec.since)}).

Rent paid on time: ${rec.onTime} of ${rec.total} ${plural(rec.word, rec.total)} (${Math.round((rec.onTime / rec.total) * 100)}%)
Longest run on time: ${rec.bestStreak} in a row
Rent now: ${a.balance > 0 ? money(a.balance) + ' owed' : 'fully paid'}

To check this reference, call ${L0.name} on ${LH.prettyPhone(L0.phone)} and quote ${code}.
From the rent records kept in Landlord Hub, ${fmtDate(T())}.`;
  }
  function referenceView(t, back) {
    const tenantSide = session.role === 'tenant';
    if (!t) return head('Tenant not found', { back });
    const rec = LH.rentRecord(state, t, T()), a = acct(t), p = propOf(unitOf(t)), L0 = state.landlord;
    const title = head('Rent reference', { back, sub: tenantSide ? 'Your payment record, to show a future landlord' : `${esc(first(t.name))}'s payment record, for a future landlord` });
    if (!rec.total) return `${title}<div class="empty">${icon('clock')}<div class="mt-s">${tenantSide ? 'Your' : esc(first(t.name)) + "'s"} rent record starts once the first rent has fallen due.</div></div>`;
    const code = LH.referenceCode(t, T());
    const strip = rec.periods.slice(-12);
    const stateWord = { ontime: 'paid on time', late: 'paid late', unpaid: 'not paid yet' };
    const pct = Math.round((rec.onTime / rec.total) * 100);
    return `${title}
      <article class="card ref-card" aria-label="Rent reference ${code}">
        <div class="between" style="align-items:flex-start"><div><div class="r-cap">Rent reference</div><div class="ref-name">${esc(t.name)}</div></div><div class="ref-code num">${code}</div></div>
        <div class="small muted mt-s">Renting in ${esc(p.area || p.name)} since ${LH.monthLabel(rec.since)} · ${howLong(rec.since)}</div>
        <div class="ref-score"><span class="num">${rec.onTime}</span> of ${rec.total} ${plural(rec.word, rec.total)} paid on time <span class="pill ${pct >= 90 ? 'paid' : pct >= 70 ? 'partial' : 'overdue'}">${pct}%</span></div>
        <div class="ref-strip" role="img" aria-label="Last ${strip.length} ${plural(rec.word, strip.length)}: ${strip.map((x) => `${x.label} ${stateWord[x.state]}`).join(', ')}">${strip.map((x) => `<i class="${x.state}" title="${esc(x.label)}: ${stateWord[x.state]}"></i>`).join('')}</div>
        <div class="legend ref-legend"><span><i class="ontime"></i>On time</span><span><i class="late"></i>Late</span><span><i class="unpaid"></i>Not paid yet</span></div>
        <dl class="kv mt">
          <dt>Longest run on time</dt><dd>${rec.bestStreak} in a row</dd>
          <dt>Paid late</dt><dd>${rec.late}</dd>
          <dt>Rent now</dt><dd>${a.balance > 0 ? `${money(a.balance)} owed` : 'Fully paid'}</dd>
          <dt>Paid through Landlord Hub</dt><dd>${money(rec.totalPaid)}</dd>
        </dl>
        <div class="ref-landlord"><div class="r-cap">Landlord who can confirm this</div><div class="r-strong">${esc(L0.business || L0.name)}</div><div>${esc(L0.name)} · <span class="num">${LH.prettyPhone(L0.phone)}</span></div></div>
        <p class="small faint" style="margin:12px 0 0">Made on ${fmtDate(T())} from the rent records ${esc(L0.name)} keeps in Landlord Hub. On time means paid in full by the due date, allowing ${LH.REF_GRACE_DAYS} days for mobile money to arrive.</p>
      </article>
      <div class="btn-row mt"><button class="btn primary" data-action="shareReference" data-id="${esc(t.id)}">${icon('chat', 'sm')}Share on WhatsApp</button><button class="btn" data-action="copyReference" data-id="${esc(t.id)}">${icon('copy', 'sm')}Copy</button></div>
      <p class="small muted mt">${tenantSide
        ? `Send it to a landlord you want to rent from. They can call ${esc(first(L0.name))} and quote <strong>${code}</strong> to check it's real.`
        : `Send it to ${esc(first(t.name))}, or to a landlord who asks about them. Anyone checking it can call you and quote <strong>${code}</strong>.`}</p>`;
  }

  /* =====================================================================
     LANDLORD
     ===================================================================== */
  const L = {};

  L.home = function () {
    const t = T(), hour = new Date().getHours();
    const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const ms = monthStats(t.getFullYear(), t.getMonth());
    // Still owed: everyone's unpaid rent, including tenants who moved out owing.
    const outstanding = Math.round(sum(state.tenants, (x) => Math.max(0, acct(x).balance)) * 100) / 100;
    const overdue = lateList();
    const overdueSum = Math.round(sum(overdue, (s) => s.a.overdue) * 100) / 100;
    const pct = ms.expected ? Math.min(100, Math.round((ms.received / ms.expected) * 100)) : 0;
    const pending = state.payments.filter((p) => p.status === 'pending');
    const recent = state.payments.filter((p) => p.status === 'confirmed').sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
    const monthName = LH.MONTHS_LONG[t.getMonth()];
    const openReq = state.requests.filter((r) => r.status !== 'done').length;
    const newReq = state.requests.filter((r) => r.status === 'open').length;
    const toRemind = remindersDue();
    // "Today" line: the few things that need the landlord, in plain words, each one tap away.
    const todo = [
      pending.length && `<button class="todo-item" data-action="jump" data-to="sec-confirm">${pending.length} payment${pending.length === 1 ? '' : 's'} to confirm</button>`,
      overdue.length && `<button class="todo-item warn" data-action="jump" data-to="sec-attention">${overdue.length} tenant${overdue.length === 1 ? '' : 's'} late</button>`,
      toRemind.length && `<button class="todo-item" data-action="remindDue">${toRemind.length} reminder${toRemind.length === 1 ? '' : 's'} to send</button>`,
      newReq && `<a class="todo-item" href="#/requests">${newReq} new repair${newReq === 1 ? '' : 's'}</a>`,
      newFromTenants().length && `<a class="todo-item" href="#/messages">${newFromTenants().length} new message${newFromTenants().length === 1 ? '' : 's'}</a>`,
      awaitingDocs().length && `<a class="todo-item" href="#/documents">${awaitingDocs().length} document${awaitingDocs().length === 1 ? '' : 's'} to sign</a>`,
    ].filter(Boolean);

    return `${head(`${greet}, ${first(state.landlord.name)}`, { sub: LH.fmtLong(t), action: `<button class="btn primary sm hide-mob" data-action="recordPayment">${icon('plus', 'sm')}Record payment</button>` })}
      <div class="todo" aria-label="Needs you today">${todo.length ? `<span class="todo-head">Today</span>${todo.join('')}` : `<span class="todo-done">${icon('check', 'sm')}All caught up. Nothing needs you today.</span>`}</div>
      <div class="stats raised" data-collapse>
        <div class="card stat" data-short="Expected"><div class="label">Expected in ${monthName}</div><div class="value">${money(ms.expected)}</div><div class="hint">${activeTenants().length} tenants</div></div>
        <div class="card stat hero" data-short="Received"><div class="label">Received</div><div class="value">${money(ms.received)}</div><div class="hint">${pct}% collected</div><div class="meter" aria-hidden="true"><i style="width:${pct}%"></i></div></div>
        <div class="card stat" data-short="Still owed"><div class="label">Still owed</div><div class="value">${money(outstanding)}</div><div class="hint">All unpaid rent</div></div>
        <div class="card stat ${overdue.length ? 'alert' : ''}" data-short="Late"><div class="label">Tenants late</div><div class="value">${overdue.length}</div><div class="hint">${overdue.length ? money(overdueSum) + ' late' : 'Nobody is late'}</div></div>
      </div>
      <section class="section">
        <div class="section-head"><h2>What would you like to do?</h2></div>
        <nav class="actions-list" aria-label="What would you like to do?">
          ${[
            // [tag, attributes, icon, big label, plain explanation, tone]
            ['button', 'data-action="helper" data-flow="tenant"', 'user', 'Add a new tenant', "I'll ask you one question at a time", 'main'],
            ['button', 'data-action="helper" data-flow="payment"', 'plus', 'Record a payment', 'A tenant paid you? Answer a few quick questions', 'main'],
            ['button', 'data-action="smsPay"', 'sms', 'Record from a payment SMS', 'Paste MTN MoMo or Airtel Money messages'],
            ['a', 'href="#/payments"', 'receipt', 'Payments and receipts', 'See every payment and open its receipt'],
            ['a', 'href="#/collections"', 'chart', 'See graphs of your money', `${money(ms.received)} received in ${monthName}`],
            ['button', 'data-action="jump" data-to="sec-attention"', 'clock', 'Who has not paid', overdue.length ? `${overdue.length} tenant${overdue.length === 1 ? '' : 's'} late · ${money(overdueSum)}` : 'Nobody is late', overdue.length ? 'warn' : ''],
            ['button', 'data-action="remindPick"', 'bell', 'Send reminders', overdue.length ? `${overdue.length} late · choose who gets a WhatsApp or SMS` : 'Choose who gets a WhatsApp or SMS'],
            ['button', 'data-action="newNotice"', 'notice', 'Send a notice', 'Tell tenants about water, power or rent'],
            ['a', 'href="#/documents"', 'file', 'Documents', awaitingDocs().length ? `${awaitingDocs().length} waiting for a signed copy` : 'Agreements, receipts, demand letters and notices to sign'],
            ['a', 'href="#/tenants"', 'users', 'My tenants', `${activeTenants().length} tenants · phone numbers and balances`],
            ['a', 'href="#/properties"', 'building', 'My properties', `${liveProps().length} propert${liveProps().length === 1 ? 'y' : 'ies'} · houses, rooms, shops and rent`],
            ['a', 'href="#/reports"', 'file', 'Reports for tax (ZRA)', 'Income by month and property'],
          ].map(([tag, attrs, ic, label, desc, tone = '']) => `<${tag} class="action-tab ${tone}" ${attrs}${tag === 'button' ? ' type="button"' : ''}>
            <span class="at-icon">${icon(ic, 'lg')}</span>
            <span class="at-text"><span class="at-label">${label}</span><span class="at-desc">${desc}</span></span>
            ${icon('chev', 'chev')}</${tag}>`).join('')}
        </nav>
      </section>
      <div class="cols">
        <div class="col">
          ${pending.length ? `<section class="section jump-target" id="sec-confirm"><div class="section-head"><h2>Waiting for you to confirm</h2></div><div class="list">
            ${pending.map(pendingRow).join('')}
          </div></section>` : ''}
          <section class="section jump-target" id="sec-collection">
            <div class="section-head"><h2>Collection</h2><a href="#/collections">See all</a></div>
            <div class="card pad">
              <div class="between"><div><div style="font-weight:650">${monthName} collection</div><div class="small muted">${money(ms.received)} of ${money(ms.expected)}${ms.deductions ? ` · ${money(ms.deductions)} deducted` : ''}</div></div><span class="pill accent num">${pct}%</span></div>
              <div class="progress mt" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
              ${chart(lastMonths(6))}
            </div>
          </section>
          <section class="section jump-target" id="sec-attention">
            <div class="section-head"><h2>Needs attention</h2>${overdue.length > 1 ? `<button class="link-btn" data-action="remindAll">Remind all ${overdue.length}</button>` : ''}</div>
            <div class="list">
              ${overdue.length ? overdue.map((s) => `<div class="row-wrap">${tenantRow(s.t, { noEnd: true, meta: `<span class="num" style="color:var(--text);font-weight:600">${money(s.a.overdue)}</span> · <span style="color:var(--overdue)">${s.a.daysLate} day${s.a.daysLate === 1 ? '' : 's'} late</span>${s.past ? ' · Moved out' : ''}` })}<button class="btn sm" data-action="remind" data-id="${esc(s.t.id)}">Remind</button></div>`).join('')
                : `<div class="empty">Everyone is up to date. Nice.</div>`}
            </div>
          </section>
        </div>
        <div class="col">
          <section class="section jump-target" id="sec-recent">
            <div class="section-head"><h2>Recent payments</h2><a href="#/payments">See all</a></div>
            <div class="list">${recent.map((p) => paymentRow(p)).join('') || '<div class="empty">No payments yet.</div>'}</div>
          </section>
          <section class="section">
            <div class="section-head"><h2>Shortcuts</h2></div>
            <div class="list">
              <a class="row" href="#/notices"><span class="tile">${icon('notice')}</span><div class="grow"><div class="title">Send a notice</div><div class="meta">Water, power, rent changes</div></div>${icon('chev', 'chev')}</a>
              <a class="row" href="#/requests"><span class="tile">${icon('tool')}</span><div class="grow"><div class="title">Repairs</div><div class="meta">${openReq} open request${openReq === 1 ? '' : 's'}</div></div>${icon('chev', 'chev')}</a>
              <a class="row" href="#/reports"><span class="tile">${icon('chart')}</span><div class="grow"><div class="title">Reports & ZRA summary</div><div class="meta">Income for ${t.getFullYear()}</div></div>${icon('chev', 'chev')}</a>
            </div>
          </section>
        </div>
      </div>`;
  };

  /* Payments and receipts: every confirmed payment, newest first, grouped by month. Tap one for its receipt. */
  L.payments = function () {
    const pays = state.payments.filter((p) => p.status === 'confirmed').sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.at || 0) - (a.at || 0)));
    const pending = state.payments.filter((p) => p.status === 'pending');
    const t = T(), key = (d) => d.slice(0, 7);
    const thisMonth = pays.filter((p) => key(p.date) === iso(t).slice(0, 7));
    const groups = [];
    pays.forEach((p) => { const g = groups[groups.length - 1]; if (g && g.key === key(p.date)) g.items.push(p); else groups.push({ key: key(p.date), items: [p] }); });
    const monthLabel = (k) => `${LH.MONTHS_LONG[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
    // Checking a receipt: a button at the top on laptops, a slim row under the totals on phones.
    return `${head('Payments and receipts', { back: 'home', sub: 'Tap a payment to see, share or save its receipt', action: pays.length ? `<button class="btn sm hide-mob" type="button" data-action="checkReceipt">${icon('search', 'sm')}Check a receipt</button>` : '' })}
      <div class="stats two raised">
        <div class="card stat hero"><div class="label">This month</div><div class="value">${money(sum(thisMonth, (p) => p.amount))}</div><div class="hint">${LH.standing(thisMonth).length} payment${LH.standing(thisMonth).length === 1 ? '' : 's'}</div></div>
        <div class="card stat"><div class="label">All receipts</div><div class="value">${LH.standing(pays).length}</div><div class="hint">${money(sum(pays, (p) => p.amount))} in total</div></div>
      </div>
      ${pays.length ? `<button class="check-receipt hide-desk" type="button" data-action="checkReceipt">${icon('search', 'sm')}<span class="grow">Check a receipt</span><span class="faint small">By its number</span>${icon('chev', 'chev')}</button>` : ''}
      ${pending.length ? `<div class="banner">${icon('clock', 'sm')}<span>${pending.length} payment${pending.length === 1 ? ' is' : 's are'} waiting for you to confirm. A receipt is made once you confirm. <a href="#/home">Go to confirm</a></span></div>` : ''}
      ${groups.map((g) => `<section class="section"><div class="section-head"><h2>${monthLabel(g.key)}</h2><span class="small muted num">${money(sum(g.items, (p) => p.amount))}</span></div>
        <div class="list">${g.items.map((p) => paymentRow(p, { receiptNo: true })).join('')}</div></section>`).join('') || '<div class="empty mt">No payments yet. Record one from the home screen.</div>'}`;
  };

  L.tenants = function () {
    const all = activeTenants().map((t) => ({ t, a: acct(t) }));
    const groups = {
      all: all,
      late: all.filter((s) => s.a.status === 'overdue' || (s.a.status === 'partial' && s.a.daysLate > 0)),
      partial: all.filter((s) => s.a.status === 'partial'),
      due: all.filter((s) => s.a.status === 'due'),
      paid: all.filter((s) => s.a.status === 'paid'),
      past: pastTenants().map((t) => ({ t, a: acct(t) })),
    };
    const chips = [['all', 'All'], ['late', 'Late'], ['partial', 'Part paid'], ['due', 'Due soon'], ['paid', 'Paid'], ['past', 'Past']];
    return `${head('Tenants', { sub: `${all.length} tenants across ${liveProps().length} properties`, action: `<button class="icon-btn" data-action="addTenant" aria-label="Add tenant">${icon('plus')}</button>` })}
      ${helperStart('tenant', 'user', 'Add a tenant', 'Hub Assistant will ask you one question at a time')}
      <div class="search"><label class="sr" for="tq">Search tenants</label>${icon('search', 'sm')}<input id="tq" class="input" type="search" placeholder="Search by name, phone or house" value="${esc(ui.tenantQuery)}" data-input="tenantSearch" autocomplete="off"></div>
      <div class="chips mt" role="tablist">${chips.map(([k, l]) => `<button class="chip${ui.tenantFilter === k ? ' active' : ''}" data-action="tenantFilter" data-f="${k}" role="tab" aria-selected="${ui.tenantFilter === k}">${l}<span class="count">${groups[k].length}</span></button>`).join('')}</div>
      <div class="list mt" id="tenant-list">${tenantListHTML(groups[ui.tenantFilter])}</div>`;
  };
  function tenantListHTML(list) {
    const q = ui.tenantQuery.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    const f = list.filter((s) => !q || s.t.name.toLowerCase().includes(q) || where(s.t).toLowerCase().includes(q) || (qd && s.t.phone.includes(qd)));
    return f.length ? f.map((s) => tenantRow(s.t)).join('') : '<div class="empty">No tenants match.</div>';
  }

  // A payment waiting for the landlord, on Home and on the tenant's page.
  function pendingRow(p) {
    const tt = byId(state.tenants, p.tenantId), check = p.by === 'link' || canFindSms();
    return `<div class="row static" style="align-items:flex-start">
      <span class="tile">${icon('wallet')}</span>
      <div class="grow"><div class="title">${esc(tt ? tt.name : 'A past tenant')} says they paid ${money(p.amount)}</div>
        <div class="meta">${esc(p.method)} · ${p.sentAt ? esc(whenText(p.sentAt)) : fmtDay(parse(p.date))} · ${p.by === 'link' ? 'from their pay link' : `Ref ${esc(p.ref || '—')}`}</div>
        ${p.note ? `<div class="small muted mt-s">“${esc(p.note)}”</div>` : ''}
        <div class="btn-row mt-s" style="max-width:360px">${check ? `<button class="btn primary sm" data-action="payCheck" data-id="${esc(p.id)}">${icon('search', 'sm')}Check</button>` : ''}<button class="btn${check ? '' : ' primary'} sm" data-action="confirmPending" data-id="${esc(p.id)}">${icon('check', 'sm')}Confirm</button><button class="btn sm" data-action="rejectPending" data-id="${esc(p.id)}">Not received</button></div>
      </div></div>`;
  }

  L.tenant = function (id) {
    const t = byId(state.tenants, id);
    if (!t) return head('Tenant not found', { back: 'tenants' });
    const a = acct(t), u = a.unit, net = LH.network(t.phone);
    const waiting = state.payments.filter((p) => p.tenantId === t.id && p.status === 'pending');
    const entries = [
      ...a.periods.map((p) => ({ date: p.due, label: `${u.period === 'term' ? '' : 'Rent · '}${p.label}${LH.tenanciesOf(state, t).length > 1 && p.space ? ` · ${p.space}` : ''}`, amount: p.amount, kind: 'charge' })),
      ...a.payments.map((p) => ({ date: parse(p.date), label: `${p.method}${p.ref ? ' · ' + p.ref : ''}`, amount: -p.amount, kind: 'pay', id: p.id, fix: p.kind === 'correction', fixed: !!LH.correctionOf(state, p.id) })),
    ].sort((x, y) => x.date - y.date || (x.kind === 'charge' ? -1 : 1));
    let run = 0;
    entries.forEach((e) => { run += e.amount; e.bal = run; });
    const shown = entries.reverse().slice(0, 12);
    const reqs = state.requests.filter((r) => r.tenantId === t.id);
    const tenancies = LH.tenanciesOf(state, t).slice().reverse();
    const tnSpace = (tn) => { const u = LH.spaceOf(state, tn); const pr = byId(state.properties, (u && u.propertyId) || tn.propertyId); return `${u ? u.label : 'A space'}${pr ? ', ' + pr.name : ''}`; };
    const tnPaid = (tn) => sum(a.payments.filter((p) => p.tenancyId === tn.id), (p) => p.amount);

    const big = a.balance > 0 ? money(a.balance) : a.balance < 0 ? money(-a.balance) : 'K0';
    const bigLabel = a.balance > 0 ? 'Owes' : a.balance < 0 ? 'In credit' : 'Balance';
    const pr = promiseOf(t), thread = threadOf(t.id);
    const threadNow = thread.length ? threadHTML(t.id, 'landlord', 4) : '';
    // Opening the tenant's page counts as reading their messages.
    const unread = thread.filter((m) => m.from === 'tenant' && !m.read);
    if (unread.length) { unread.forEach((m) => { m.read = true; }); save(); }

    return `${head(t.name, { back: 'tenants', sub: esc(where(t)), action: `<button class="btn sm" data-action="editTenant" data-id="${esc(t.id)}">${icon('edit', 'sm')}Edit</button>` })}
      <div class="cols"><div class="col">
      <div class="card pad">
        <div class="between"><div class="small muted" style="font-weight:550">${bigLabel}</div>${pill(a)}</div>
        <div style="font:680 32px/1.15 var(--font-display);letter-spacing:-.03em;margin:6px 0 4px" class="num">${big}</div>
        <div class="small muted">${statusLine(a)}</div>
        ${pr ? `<div class="promise-line${pr.past ? ' past' : ''}">${icon('clock', 'sm')}<span>${esc(first(t.name))} ${pr.past ? `said they'd pay by ${fmtDay(pr.date)}` : `will pay on ${LH.fmtLong(pr.date)}`}</span></div>` : ''}
        ${a.balance > 0 ? `<div class="mt">${rentSum(a)}</div>` : ''}
        <div class="btn-row mt">
          <button class="btn primary" data-action="recordPayment" data-id="${esc(t.id)}">${icon('plus', 'sm')}Add payment</button>
          ${a.balance > 0 ? `<button class="btn" data-action="remind" data-id="${esc(t.id)}">${icon('bell', 'sm')}Remind</button>` : ''}
        </div>
        ${canFindSms() && session.role === 'landlord' ? `<button class="btn block mt-s" data-action="checkRent" data-id="${esc(t.id)}">${icon('search', 'sm')}Check for their payment message</button>` : ''}
      </div>
      ${waiting.length ? `<section class="section"><div class="section-head"><h2>Waiting for you to confirm</h2></div><div class="list">${waiting.map(pendingRow).join('')}</div></section>` : ''}
      <section class="section"><div class="section-head"><h2>Ledger</h2><span class="small faint">Newest first</span></div>
        <div class="list ledger">${shown.map((e) => `<${e.id ? `button data-action="receipt" data-id="${esc(e.id)}"` : 'div'} class="row${e.id ? '' : ' static'}">
            <div class="grow"><div class="title" style="font-weight:${e.kind === 'pay' ? 560 : 500}">${e.fix ? 'Correction' : e.kind === 'pay' ? `Payment received${e.fixed ? ' (corrected)' : ''}` : esc(e.label)}</div><div class="meta">${fmtDate(e.date)}${e.kind === 'pay' ? ' · ' + esc(e.label) : ''}</div></div>
            <div class="end"><span class="amount ${e.kind === 'pay' && !e.fix ? 'credit' : ''}" style="font-weight:600">${e.kind === 'pay' && !e.fix ? '+' + money(-e.amount) : money(e.amount)}</span><span class="bal num">${e.bal < 0 ? money(-e.bal) + ' credit' : 'Bal ' + money(e.bal)}</span></div>
          </${e.id ? 'button' : 'div'}>`).join('')}
        </div>
        ${entries.length > 12 ? `<div class="small faint mt-s" style="padding:0 2px">Showing the latest 12 of ${entries.length} entries.</div>` : ''}
      </section>
      </div><div class="col">
      <section class="section" id="messages"><div class="section-head"><h2>Messages</h2>${thread.length > 4 ? `<button class="link-btn" data-action="conversation" data-id="${esc(t.id)}">See all ${thread.length}</button>` : ''}</div>
        <div class="card pad">${threadNow || `<div class="small muted">No messages yet. ${esc(first(t.name))} can reply to your notices and reminders in the app, so you don't have to call.</div>`}
          <button class="btn block mt" data-action="messageTenant" data-id="${esc(t.id)}">${icon('chat', 'sm')}Write to ${esc(first(t.name))}</button></div>
      </section>
      <section class="section"><div class="section-head"><h2>App account</h2></div>
        ${isLinked(t)
          ? `<div class="card pad link-card ok"><span class="at-icon">${icon('check')}</span><div class="grow"><strong>Linked to you</strong><div class="small muted">${t.linked ? `Joined on ${fmtDate(parse(t.linked.at))}. ` : ''}${esc(first(t.name))} sees their rent and receipts on their own phone.</div></div></div>`
          : `<div class="card pad link-card"><span class="at-icon">${icon('link')}</span><div class="grow"><strong>Not linked yet</strong><div class="small muted">${t.invite && t.invite.sentAt ? `Invite sent ${fmtDay(parse(t.invite.sentAt))}. Waiting for ${esc(first(t.name))} to open it.` : `Send ${esc(first(t.name))} a link so they can see their rent and pay in the app.`}</div>
              <button class="btn primary sm mt-s" data-action="invite" data-id="${esc(t.id)}">${icon('send', 'sm')}${t.invite && t.invite.sentAt ? 'Send the link again' : 'Send invite link'}</button></div></div>`}
      </section>
      <section class="section"><div class="section-head"><h2>Details</h2><button class="link-btn" data-action="editTenant" data-id="${esc(t.id)}">Edit details</button></div>
        <div class="card pad"><dl class="kv">
          <dt>Phone</dt><dd>${LH.prettyPhone(t.phone)} ${net ? `<span class="net ${net}" style="margin-left:6px">${net}</span>` : ''}</dd>
          ${(t.lines || []).length ? `<dt>Also pays from</dt><dd>${t.lines.map((p) => `${LH.prettyPhone(p)}${LH.network(p) ? ` <span class="net ${LH.network(p)}" style="margin-left:6px">${LH.network(p)}</span>` : ''}`).join('<br>')}</dd>` : ''}
          <dt>${u.period === 'term' ? 'Rent per term' : 'Monthly rent'}</dt><dd>${money(rateNow(u).rent)}${LH.nextRate(u, T()) ? `<div class="small" style="color:var(--accent);font-weight:600">${money(LH.nextRate(u, T()).rent)} from ${fmtDate(parse(LH.nextRate(u, T()).from))}</div>` : ''}</dd>
          ${rateNow(u).service ? `<dt>${esc(u.serviceName || 'Service charge')}</dt><dd>${money(rateNow(u).service)}</dd>` : ''}
          <dt>Pays</dt><dd>${howOften(t)}${perWord(t) !== 'month' && perWord(t) !== 'term' ? ` · ${money(a.per)} each time` : ''}</dd>
          <dt>Rent due on</dt><dd>${ordinal(t.dueDay)}${perWord(t) === 'month' ? ' of the month' : perWord(t) === 'term' ? ' of the term' : `, every ${perWord(t)}`}</dd>
          <dt>Next due</dt><dd>${fmtDate(a.dueDate)}</dd>
          <dt>Deposit held</dt><dd>${money(t.deposit || 0)}</dd>
          <dt>Moved in</dt><dd>${fmtDate(parse(t.since))}</dd>
          <dt>Reminders</dt><dd>${esc(LH.remindWords(LH.remindFor(reminderSettings(), t)))}${t.remind ? '' : ' <span class="faint">(usual days)</span>'}</dd>
        </dl>
        <div class="btn-row mt">
          <a class="btn sm" href="tel:+${LH.intl(t.phone)}">${icon('phone', 'sm')}Call</a>
          <a class="btn sm" href="${LH.waLink(t.phone, `Dear ${t.name},\n\n`)}" target="_blank" rel="noopener">${icon('chat', 'sm')}WhatsApp</a>
        </div>
        <button class="btn block mt-s" data-action="editTenant" data-id="${esc(t.id)}">${icon('edit', 'sm')}Edit details</button></div>
      </section>
      <section class="section"><div class="section-head"><h2>Documents</h2><a href="#/documents/${esc(t.id)}">See all</a></div>
        <div class="list">${newestDocs(documents().filter((x) => x.tenantId === t.id)).slice(0, 3).map((x) => docRow(x)).join('') || '<div class="empty">No documents yet.</div>'}</div>
        <button class="btn block mt-s" data-action="docNew" data-id="${esc(t.id)}">${icon('plus', 'sm')}New document</button>
      </section>
      <section class="section"><div class="section-head"><h2>Repairs</h2></div>
        <div class="list">${reqs.length ? reqs.map(requestRow).join('') : '<div class="empty">No repair requests.</div>'}</div>
      </section>
      <section class="section"><div class="section-head"><h2>Tenancies</h2><span class="small faint">${tenancies.length === 1 ? 'Where they live' : 'Newest first'}</span></div>
        <div class="list">${tenancies.map((tn) => `<div class="row static" style="align-items:flex-start"><span class="tile ${tn.moveOut ? 'neutral' : ''}">${icon(tn.moveOut ? 'door' : 'home')}</span>
          <div class="grow"><div class="title">${esc(tnSpace(tn))}</div>
            <div class="meta">${tn.moveOut ? `${fmtDate(parse(tn.moveIn))} – ${fmtDate(parse(tn.moveOut))}` : `Since ${fmtDate(parse(tn.moveIn))}${tn.chargeFrom && tn.chargeFrom > iso(T()) ? ` · rent from ${fmtDate(parse(tn.chargeFrom))}` : ''}`}</div>
            <div class="meta">${money(tnPaid(tn))} paid during this tenancy</div></div>
          ${tn.moveOut ? '' : '<span class="pill paid">Now</span>'}</div>`).join('') || '<div class="empty">No tenancy yet.</div>'}</div>
        ${t.ended ? `<div class="btn-row mt-s"><button class="btn primary" data-action="bringBack" data-id="${esc(t.id)}">${icon('plus', 'sm')}Bring ${esc(first(t.name))} back</button></div>` : ''}
      </section>
      <section class="section"><div class="list">
        <a class="row" href="#/reference/${esc(t.id)}"><span class="tile neutral">${icon('shield')}</span><div class="grow"><div class="title">Rent reference</div><div class="meta">Their payment record, for a future landlord</div></div>${icon('chev', 'chev')}</a>
        <button class="row" data-action="noticeTo" data-id="${esc(t.id)}"><span class="tile neutral">${icon('file')}</span><div class="grow"><div class="title">Send a letter</div><div class="meta">Late notice, rent change, notice to vacate</div></div>${icon('chev', 'chev')}</button>
        ${t.ended ? '' : `<button class="row" data-action="endTenancy" data-id="${esc(t.id)}"><span class="tile neutral">${icon('door')}</span><div class="grow"><div class="title">End tenancy</div><div class="meta">Frees ${esc(u.label)} for a new tenant. Their history stays.</div></div>${icon('chev', 'chev')}</button>`}
      </div></section>
      </div></div>`;
  };
  const ordinal = (x) => { const n = Math.round(Number(x)) || 0; return n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'); };

  L.properties = function () {
    const t = T();
    const props = liveProps();
    const liveUnits = state.units.filter((u) => props.some((p) => p.id === u.propertyId));
    const chips = [['all', 'All'], ['boarding', 'Boarding houses'], ['homes', 'Houses & flats'], ['shops', 'Shops']];
    const count = (k) => (k === 'all' ? props.length : props.filter((p) => propGroup(p) === k).length);
    const shown = ui.propFilter === 'all' ? props : props.filter((p) => propGroup(p) === ui.propFilter);
    const emptyText = { all: 'No properties yet. Tap + to add your first one.', boarding: 'No boarding houses yet.', homes: 'No houses or flats yet.', shops: 'No shops yet. Tap + and choose “Shops” to add them.' }[ui.propFilter];
    return `${head('Properties', { sub: `${liveUnits.length} places to rent · ${liveUnits.filter((u) => tenantIn(u)).length} rented out`, action: `<button class="icon-btn" data-action="addProperty" aria-label="Add property">${icon('plus')}</button>` })}
      ${helperStart('property', 'building', 'Add a property', 'Hub Assistant will ask you one question at a time')}
      <div class="chips" role="tablist" aria-label="Show">${chips.map(([k, l]) => `<button class="chip${ui.propFilter === k ? ' active' : ''}" data-action="propFilter" data-f="${k}" role="tab" aria-selected="${ui.propFilter === k}">${l}<span class="count">${count(k)}</span></button>`).join('')}</div>
      <div class="stack mt">${shown.length ? '' : `<div class="empty">${emptyText}</div>`}${shown.map((p) => {
        const units = state.units.filter((u) => u.propertyId === p.id);
        const occ = units.filter((u) => tenantIn(u));
        const ten = occ.map(tenantIn);
        const ms = monthStats(t.getFullYear(), t.getMonth(), p.id);
        const late = ten.filter((x) => acct(x).overdue > 0).length;
        const pct = ms.expected ? Math.min(100, Math.round((ms.received / ms.expected) * 100)) : null;
        return `<a class="card pad" href="#/property/${esc(p.id)}" style="display:block;color:inherit">
          <div class="between"><div style="min-width:0"><div style="font-weight:650;font-size:16px">${esc(p.name)}</div><div class="small muted">${esc(p.area)} · ${p.kind === 'boarding' ? `Boarding house · ${new Set(units.map(houseOf)).size} house${new Set(units.map(houseOf)).size === 1 ? '' : 's'}` : p.kind === 'shops' ? `Shops · ${units.length} shop${units.length === 1 ? '' : 's'}` : p.kind === 'house' ? 'House' : 'Flats or houses'}</div></div>${icon('chev', 'chev')}</div>
          <div class="stats mt" style="grid-template-columns:repeat(3,1fr) !important;gap:8px">
            <div><div class="small muted">${p.kind === 'boarding' ? 'Beds taken' : 'Rented out'}</div><div style="font-weight:650" class="num">${occ.length} of ${units.length}</div></div>
            <div><div class="small muted">This month</div><div style="font-weight:650" class="num">${pct === null ? '—' : money(ms.received)}</div></div>
            <div><div class="small muted">Late</div><div style="font-weight:650;${late ? 'color:var(--overdue)' : ''}" class="num">${late}</div></div>
          </div>
          ${pct === null ? `<div class="small faint mt">No rent due this month${p.kind === 'boarding' ? ' — beds are billed per term' : ''}.</div>` : `<div class="progress mt"><span style="width:${pct}%"></span></div>`}
        </a>`;
      }).join('')}</div>`;
  };

  L.property = function (id) {
    const p = byId(state.properties, id);
    if (!p || p.deleted) return `${head('Property not found', { back: 'properties' })}<div class="empty">It may have been deleted.</div>`;
    const units = state.units.filter((u) => u.propertyId === p.id);
    const care = state.caretakers.filter((c) => c.propertyIds.includes(p.id));
    const boarding = p.kind === 'boarding';
    // Each room with its spaces. A space shows who lives there (tap to open them) or, if it's
    // empty, an "Add tenant" button for that exact space.
    const rooms = roomsOf(p.id);
    const spaceRow = (u, room) => {
      const t = tenantIn(u), many = unitsIn(room).length > 1;
      const name = many ? spaceName(u, room) : 'Lives here';
      if (t) return tenantRow(t).replace(`<div class="meta">${esc(where(t))}</div>`, `<div class="meta">${esc(name)}</div>`);
      return `<div class="row-wrap"><div class="row static"><span class="tile neutral">${icon('plus')}</span><div class="grow"><div class="title">${esc(many ? spaceName(u, room) : 'Empty')}</div><div class="meta">${many ? 'Empty · ' : ''}${money(rateNow(u).rent)}/${perLabel(u)}${rateNext(u)}</div></div></div><button class="btn primary sm" data-action="addTenant" data-unit="${esc(u.id)}">Add tenant</button></div>`;
    };
    const roomCard = (room) => {
      const us = unitsIn(room), taken = us.filter((u) => tenantIn(u)).length;
      const rents = [...new Set(us.map((u) => rateNow(u).rent))];
      const rentText = rents.length === 1 ? `${money(rents[0])}/${perLabel(us[0])}${us.length > 1 ? ' per space' : ''}` : 'Rents differ';
      return `<section class="section room"><div class="section-head"><div><h2>${esc(room.name)}</h2><div class="small muted num">${rentText}${us.length > 1 ? ` · ${taken} of ${us.length} spaces taken` : ''}</div></div><button class="link-btn" data-action="editRoom" data-id="${esc(room.id)}">Edit</button></div>
        <div class="list">${us.map((u) => spaceRow(u, room)).join('') || '<div class="empty">No spaces.</div>'}</div></section>`;
    };
    const spacesHere = rooms.flatMap(unitsIn);
    const free = spacesHere.filter((u) => !tenantIn(u)).length;
    const body = rooms.length ? rooms.map(roomCard).join('') : `<div class="empty">${icon('building')}<div class="mt-s">No ${oneEach(p) ? placeWord(p, 2) : 'rooms'} yet.</div><button class="btn primary mt" data-action="addRooms" data-id="${esc(p.id)}">${icon('plus', 'sm')}Add ${oneEach(p) ? placeWord(p, 2) : 'rooms'}</button></div>`;
    return `${head(p.name, { back: 'properties', sub: `${esc(p.area)} · ${rooms.length} ${oneEach(p) ? placeWord(p, rooms.length) : rooms.length === 1 ? 'room' : 'rooms'}${spacesHere.length !== rooms.length ? `, ${spacesHere.length} spaces` : ''} · ${free} free`, action: `<div class="head-actions"><button class="btn sm" data-action="editProperty" data-id="${esc(p.id)}">${icon('edit', 'sm')}Edit</button><button class="btn sm" data-action="addRooms" data-id="${esc(p.id)}">${icon('plus', 'sm')}${p.kind === 'shops' ? 'Shops' : oneEach(p) ? 'Flats' : 'Rooms'}</button></div>` })}
      ${body}
      <section class="section"><div class="section-head"><h2>Caretaker</h2><a href="#/caretakers">Manage</a></div>
        <div class="list">${care.length ? care.map((c) => `<div class="row static"><span class="avatar">${initials(c.name)}</span><div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${LH.prettyPhone(c.phone)} · records cash payments</div></div></div>`).join('') : '<div class="empty">No caretaker for this property.</div>'}</div>
      </section>
      <section class="section"><div class="list">
        <button class="row" data-action="deleteProperty" data-id="${esc(p.id)}"><span class="tile neutral" style="color:var(--overdue)">${icon('x')}</span><div class="grow"><div class="title" style="color:var(--overdue)">Delete this property</div><div class="meta">Removes it from your list. You can undo straight after.</div></div></button>
      </div></section>`;
  };

  L.notices = function () {
    const list = [...state.notices].sort((a, b) => (a.date < b.date ? 1 : -1));
    return `${head('Notices', { sub: 'In the app, by WhatsApp and by SMS', action: `<button class="btn primary sm" data-action="newNotice">${icon('plus', 'sm')}New</button>` })}
      <div class="list">${list.map((n) => `<button class="row" data-action="viewNotice" data-id="${esc(n.id)}" style="align-items:flex-start">
        <span class="tile">${icon('notice')}</span>
        <div class="grow"><div class="title">${esc(n.title)}</div><div class="notice-body">${esc(n.body)}</div><div class="meta mt-s">${fmtDay(parse(n.date))} · ${esc(audienceName(n.audience))} · ${n.channels.map(channelName).join(', ')}</div></div>
      </button>`).join('') || '<div class="empty">No notices yet.</div>'}</div>`;
  };
  const channelName = (c) => ({ app: 'App', whatsapp: 'WhatsApp', sms: 'SMS' }[c] || c);
  // A notice goes to 'all', one property id, one tenant id, or a list of tenant ids.
  function audienceName(a) {
    if (a === 'all') return 'All tenants';
    if (Array.isArray(a)) {
      const names = a.map((id) => byId(state.tenants, id)).filter(Boolean).map((t) => t.name);
      if (names.length <= 1) return names[0] || 'Tenants';
      return names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
    }
    const p = byId(state.properties, a); if (p) return p.name;
    const t = byId(state.tenants, a); if (t) return t.name;
    return 'Tenants';
  }
  function audienceTenants(a) {
    if (a === 'all') return activeTenants();
    if (Array.isArray(a)) return activeTenants().filter((t) => a.includes(t.id));
    if (byId(state.properties, a)) return activeTenants().filter((t) => unitOf(t).propertyId === a);
    const t = byId(state.tenants, a); return t ? [t] : [];
  }

  L.requests = function () {
    const order = { open: 0, progress: 1, done: 2 };
    const list = [...state.requests].sort((a, b) => order[a.status] - order[b.status] || (a.date < b.date ? 1 : -1));
    return `${head('Repairs', { back: 'home', sub: 'Requests from tenants' })}
      <div class="list">${list.map(requestRow).join('') || '<div class="empty">No requests.</div>'}</div>`;
  };
  function requestRow(r) {
    const st = { open: ['New', 'overdue'], progress: ['In progress', 'partial'], done: ['Done', 'paid'] }[r.status] || ['New', 'overdue'];
    const canEdit = session.role !== 'tenant';
    return `<${canEdit ? `button data-action="requestStatus" data-id="${esc(r.id)}"` : 'div'} class="row${canEdit ? '' : ' static'}" style="align-items:flex-start">
      <span class="tile neutral">${icon('tool')}</span>
      <div class="grow"><div class="title" style="white-space:normal">${esc(r.text)}</div><div class="meta">${esc(r.category)} · ${session.role === 'tenant' ? '' : esc(tenantName(r.tenantId)) + ' · '}${fmtDay(parse(r.date))}</div></div>
      <div class="end"><span class="pill ${st[1]}">${st[0]}</span></div>
    </${canEdit ? 'button' : 'div'}>`;
  }

  L.messages = function () {
    const groups = {};
    messages().forEach((m) => { (groups[m.tenantId] = groups[m.tenantId] || []).push(m); });
    const rows = Object.keys(groups).map((tid) => {
      const list = groups[tid].sort((x, y) => x.at - y.at);
      return { t: byId(state.tenants, tid), last: list[list.length - 1], unread: list.filter((m) => m.from === 'tenant' && !m.read).length };
    }).filter((r) => r.t).sort((x, y) => (y.unread > 0) - (x.unread > 0) || y.last.at - x.last.at);
    return `${head('Messages', { back: 'more', sub: 'Replies from your tenants' })}
      <div class="list">${rows.map(({ t, last, unread }) => {
        const pr = promiseOf(t);
        return `<a class="row" href="#/tenant/${esc(t.id)}">
          <span class="avatar">${initials(t.name)}</span>
          <div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${last.from === 'landlord' ? 'You: ' : ''}${esc(snippet(last.text, 80))}</div>${pr ? `<div class="meta promise${pr.past ? ' past' : ''}">${esc(promiseText(pr))}</div>` : ''}</div>
          <div class="end"><span class="small muted">${fmtDay(parse(last.date))}</span>${unread ? `<span class="pill accent">${unread} new</span>` : ''}</div>
        </a>`;
      }).join('') || '<div class="empty">No messages yet. When a tenant replies to a notice or a rent reminder, it shows here.</div>'}</div>
      <p class="small faint mt" style="padding:0 2px">Tenants reply from the app on their own phone. For now, messages reach you once records sync online; until then they can use “Send by WhatsApp instead”.</p>`;
  };
  L.reference = function (id) { return referenceView(byId(state.tenants, id), 'tenant/' + id); };

  L.more = function () {
    const item = (href, ic, title, meta) => `<a class="row" href="#/${href}"><span class="tile">${icon(ic)}</span><div class="grow"><div class="title">${title}</div><div class="meta">${meta}</div></div>${icon('chev', 'chev')}</a>`;
    return `${head('More')}
      ${cloudCard()}
      ${textSizeCard()}
      ${smsAutoCard()}
      <div class="list mt">
        ${item('reports', 'chart', 'Reports & ZRA summary', 'Income by month and property')}
        ${item('messages', 'chat', 'Messages from tenants', newFromTenants().length ? `${newFromTenants().length} new` : 'Replies to notices and reminders')}
        ${item('documents', 'file', 'Documents', awaitingDocs().length ? `${awaitingDocs().length} waiting for a signed copy` : 'Make, sign and keep letters and agreements')}
        ${item('requests', 'tool', 'Repairs', `${state.requests.filter((r) => r.status !== 'done').length} open`)}
        ${item('reminders', 'bell', 'Rent reminders', rentNotesOn() ? 'On: your phone reminds you when rent is due or late' : 'Get reminded when rent is due or late')}
        ${item('caretakers', 'key', 'Caretakers', `${state.caretakers.length} caretaker${state.caretakers.length === 1 ? '' : 's'}`)}
        ${item('activity', 'clock', 'Activity log', 'Who did what, and when')}
      </div>
      <div class="list mt">
        ${item('privacy', 'shield', 'Account & privacy', 'Profile, payout wallet, your data')}
      </div>
      ${demoControls()}`;
  };

  function demoControls() {
    // Real records online: no demo switching or resetting, which would overwrite them.
    if (session && session.uid) {
      const online = session.member || cloudPref().uid === session.uid;
      return `<section class="section"><div class="list"><button class="row" data-action="logout"><span class="tile neutral">${icon('logout')}</span><div class="grow"><div class="title">Log out</div><div class="meta">Your records stay ${online ? 'online' : 'on this phone'}. Sign in again with your number to see them.</div></div></button></div></section>`;
    }
    return `<section class="section"><div class="section-head"><h2>Demo</h2></div><div class="list">
      <button class="row" data-action="switchRole"><span class="tile neutral">${icon('swap')}</span><div class="grow"><div class="title">View as landlord, tenant or caretaker</div><div class="meta">See what each person sees</div></div>${icon('chev', 'chev')}</button>
      <button class="row" data-action="resetDemo"><span class="tile neutral">${icon('clock')}</span><div class="grow"><div class="title">Reset demo data</div><div class="meta">Start again with sample properties</div></div></button>
      <button class="row" data-action="logout"><span class="tile neutral">${icon('logout')}</span><div class="grow"><div class="title">Log out</div></div></button>
    </div></section>`;
  }

  /* All collections, one year at a time: chart, month-by-month table and the year's deductions. */
  L.collections = function (yy) {
    const t = T(), now = t.getFullYear();
    const years = LH.moneyYears(state, t);
    const y = years.includes(Number(yy)) ? Number(yy) : now;
    const lastM = y === now ? t.getMonth() : 11;
    const months = [];
    for (let m = 0; m <= lastM; m++) months.push({ m, label: LH.MONTHS[m], ...monthStats(y, m) });
    const r2 = (n) => Math.round(n * 100) / 100;
    const tot = { expected: r2(sum(months, (x) => x.expected)), received: r2(sum(months, (x) => x.received)), deductions: r2(sum(months, (x) => x.deductions)) };
    const kept = r2(tot.received - tot.deductions);
    const rate = tot.expected ? Math.round((tot.received / tot.expected) * 100) : 0;
    const ded = deductionsIn(y).sort((a, b) => (a.date < b.date ? 1 : -1));
    const propName = (id) => (id ? (byId(state.properties, id) || {}).name || 'Property' : 'All properties');
    return `${head('Collections', { back: 'home', sub: y === now ? `January to ${LH.MONTHS_LONG[lastM]} ${y}` : `All of ${y}`, action: `<button class="btn sm" data-action="addDeduction">${icon('plus', 'sm')}Deduction</button>` })}
      <div class="chips" role="tablist" aria-label="Year">${years.map((v) => `<a class="chip${v === y ? ' active' : ''}" href="#/collections/${v}" role="tab" aria-selected="${v === y}">${v}</a>`).join('')}</div>
      <div class="stats raised mt">
        <div class="card stat"><div class="label">Expected</div><div class="value">${money(tot.expected)}</div><div class="hint">Rent billed</div></div>
        <div class="card stat"><div class="label">Received</div><div class="value">${money(tot.received)}</div><div class="hint">${rate}% collected</div></div>
        <div class="card stat"><div class="label">Deductions</div><div class="value">${money(tot.deductions)}</div><div class="hint">${ded.length} item${ded.length === 1 ? '' : 's'}</div></div>
        <div class="card stat"><div class="label">You kept</div><div class="value">${money(kept)}</div><div class="hint">Received less deductions</div></div>
      </div>
      <div class="cols"><div class="col">
        <section class="section"><div class="card pad"><div style="font-weight:650">Month by month</div>${chart(months)}</div></section>
        <section class="section"><div class="section-head"><h2>Each month</h2></div>
          <div class="list table-wrap"><table class="t months-t"><thead><tr><th>Month</th><th class="r">Expected</th><th class="r">Received</th><th class="r">Deducted</th><th class="r">Kept</th></tr></thead><tbody>
            ${[...months].reverse().map((x) => `<tr><td>${LH.MONTHS[x.m]}</td><td class="r">${money(x.expected)}</td><td class="r">${money(x.received)}</td><td class="r">${x.deductions ? '−' + money(x.deductions) : '—'}</td><td class="r"><strong>${money(x.received - x.deductions)}</strong></td></tr>`).join('')}
          </tbody><tfoot><tr><td>Total</td><td class="r">${money(tot.expected)}</td><td class="r">${money(tot.received)}</td><td class="r">${tot.deductions ? '−' + money(tot.deductions) : '—'}</td><td class="r">${money(kept)}</td></tr></tfoot></table></div>
        </section>
      </div><div class="col">
        <section class="section"><div class="section-head"><h2>Deductions in ${y}</h2><button class="link-btn" data-action="addDeduction">Add</button></div>
          <div class="list">${ded.map((d) => `<div class="row static"><span class="tile neutral">${icon(d.reason === 'Repairs' ? 'tool' : d.reason === 'Caretaker pay' ? 'key' : d.reason === 'Mobile money fees' ? 'wallet' : 'receipt')}</span>
            <div class="grow"><div class="title">${esc(d.reason)}</div><div class="meta">${esc(d.note ? d.note + ' · ' : '')}${esc(propName(d.propertyId))} · ${fmtDay(parse(d.date))}</div></div>
            <div class="end"><span class="num" style="font-weight:600">−${money(d.amount)}</span><button class="link-btn small" data-action="removeDeduction" data-id="${esc(d.id)}" aria-label="Remove this deduction">Remove</button></div></div>`).join('') || '<div class="empty">No deductions this year.</div>'}</div>
        </section>
      </div></div>`;
  };

  function deductionSheet() {
    const t = T();
    openSheet(`${sheetHead('Add a deduction')}
      <p class="small muted" style="margin:-4px 0 14px">Money taken out of the rent you collected, such as repairs, caretaker pay or mobile money fees.</p>
      <form data-form="deduction" autocomplete="off">
        <label class="field"><span class="label">Amount</span><div class="input-group"><span class="prefix">K</span><input class="input" name="amount" type="number" inputmode="decimal" min="1" step="0.01" required autofocus></div></label>
        <label class="field"><span class="label">What for</span><select class="input" name="reason">${LH.DEDUCTION_REASONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
        <label class="field"><span class="label">Property</span><select class="input" name="property"><option value="">All properties</option>${liveProps().map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
        <label class="field"><span class="label">Date</span><input class="input" name="date" type="date" value="${iso(t)}" max="${iso(t)}" required></label>
        <label class="field"><span class="label">Note <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="note" placeholder="e.g. Plumber for Flat 4"></label>
        <button class="btn primary block lg" type="submit">Save deduction</button>
      </form>`);
  }

  L.reports = function () {
    const t = T(), y = t.getFullYear();
    const months = [];
    for (let m = 0; m <= t.getMonth(); m++) months.push({ label: LH.MONTHS[m], ...monthStats(y, m) });
    const total = sum(months, (x) => x.received), expected = sum(months, (x) => x.expected);
    const byProp = state.properties.map((p) => {
      const got = sum(state.payments.filter((x) => x.status === 'confirmed' && placeOfPayment(x).propertyId === p.id && x.date.startsWith(String(y))), (x) => x.amount);
      return { p, got };
    }).filter((x) => !x.p.deleted || x.got);
    const spaces = state.units.filter((u) => liveProps().some((p) => p.id === u.propertyId)), rented = spaces.filter((u) => tenantIn(u)).length;
    const tax = total * 0.04;
    return `${head('Reports', { back: 'more', sub: `January to ${LH.MONTHS_LONG[t.getMonth()]} ${y}`, action: `<button class="btn sm" data-action="exportCsv">${icon('download', 'sm')}CSV</button>` })}
      <div class="stats">
        <div class="card stat"><div class="label">Rent received</div><div class="value">${money(total)}</div><div class="hint">${y} so far</div></div>
        <div class="card stat"><div class="label">Collection rate</div><div class="value">${expected ? Math.round((total / expected) * 100) : 0}%</div><div class="hint">of ${money(expected)} billed</div></div>
        <div class="card stat"><div class="label">Occupancy</div><div class="value">${spaces.length ? Math.round((rented / spaces.length) * 100) + '%' : '—'}</div><div class="hint">${spaces.length - rented} empty</div></div>
        <div class="card stat"><div class="label">Deposits held</div><div class="value">${money(sum(activeTenants(), (x) => x.deposit || 0))}</div><div class="hint">Refundable</div></div>
      </div>
      <div class="cols"><div class="col">
      <section class="section"><div class="card pad"><div style="font-weight:650">Month by month</div>${chart(months.slice(-12))}</div></section>
      <section class="section"><div class="section-head"><h2>By property</h2></div>
        <div class="list"><table class="t"><thead><tr><th>Property</th><th class="r">Received</th></tr></thead><tbody>
          ${byProp.map((x) => `<tr><td>${esc(x.p.name)}</td><td class="r">${money(x.got)}</td></tr>`).join('')}
        </tbody></table></div>
      </section>
      </div><div class="col">
      <section class="section"><div class="section-head"><h2>ZRA rental income summary</h2></div>
        <div class="card pad">
          <dl class="kv">
            <dt>Gross rental income, ${y}</dt><dd>${money(total)}</dd>
            <dt>Estimated tax at 4%</dt><dd>${money(tax)}</dd>
            <dt class="total">Kept after tax</dt><dd class="total">${money(total - tax)}</dd>
          </dl>
          <div class="banner warn">${icon('info', 'sm')}<span>Estimate only. Assumes the residential rental income tax rate of 4% for income up to K800,000 a year. Confirm current rates with ZRA or your tax adviser before filing.</span></div>
          <button class="btn block mt" data-action="exportCsv">${icon('download', 'sm')}Download payments for ${y}</button>
        </div>
      </section>
      <section class="section"><div class="section-head"><h2>Weekly WhatsApp summary</h2></div>
        <div class="card pad"><div class="prose small" style="background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:12px">${esc(weeklySummary())}</div>
        <a class="btn block mt" href="${LH.waLink('', weeklySummary())}" target="_blank" rel="noopener">${icon('chat', 'sm')}Share on WhatsApp</a>
        <div class="small faint mt-s">Share it with a partner or family member who helps with the property.</div></div>
      </section>
      </div></div>`;
  };
  function weeklySummary() {
    const t = T(), wk = LH.addDays(t, -6);
    const week = sum(state.payments.filter((p) => p.status === 'confirmed' && parse(p.date) >= wk && parse(p.date) <= t), (p) => p.amount);
    const ms = monthStats(t.getFullYear(), t.getMonth());
    const late = lateList().map((s) => s.a);
    const pend = state.payments.filter((p) => p.status === 'pending').length;
    return `Landlord Hub · week of ${fmtDay(wk)}–${fmtDay(t)}\n` +
      `Received this week: ${money(week)}\n` +
      `${LH.MONTHS_LONG[t.getMonth()]} so far: ${money(ms.received)} of ${money(ms.expected)}\n` +
      `Overdue: ${late.length} tenant${late.length === 1 ? '' : 's'}, ${money(sum(late, (a) => a.overdue))}\n` +
      (pend ? `Waiting for your confirmation: ${pend}` : 'Nothing waiting for confirmation');
  }

  const remindSwitches = (on, action) => LH.REMIND_DAYS.map((d) => `<label class="switch"><div class="grow"><div style="font-weight:560">${d.name}${d.days < 0 ? ' rent is due' : ''}</div><div class="small muted">${d.key === 'weekly' ? 'Until the rent is paid' : 'Only while rent is unpaid'}</div></div><input type="checkbox" data-action="${action}" data-k="${d.key}" ${on[d.key] ? 'checked' : ''}></label>`).join('');
  L.reminders = function () {
    const r = reminderSettings(), own = activeTenants().filter((t) => t.remind);
    const sample = activeTenants().find((t) => acct(t).status === 'overdue') || activeTenants()[0];
    const native = !!(window.LHNative && window.LHNative.notify), on = rentNotesOn();
    const status = !native
      ? `<div class="card pad link-card"><span class="at-icon">${icon('bell')}</span><div class="grow"><strong>In the Android app</strong><div class="small muted">Your phone reminds you on these days, even when Landlord Hub is closed. Here in the browser, late tenants show under the bell on Home.</div></div></div>`
      : on
        ? `<div class="card pad link-card ok"><span class="at-icon">${icon('check')}</span><div class="grow"><strong>On: this phone reminds you</strong><div class="small muted">At 9:00 on the days below, for tenants who haven't paid. Tap the reminder to check the message and send it.</div><button class="btn sm mt-s" data-action="rentNotesOff">Turn off on this phone</button></div></div>`
        : `<div class="card pad link-card"><span class="at-icon">${icon('bell')}</span><div class="grow"><strong>Get reminded when rent is due</strong><div class="small muted">Your phone tells you at 9:00 on the days below which tenants haven't paid. Tap it, check the message, and send it to them.</div><button class="btn primary sm mt-s" data-action="rentNotesOn">Turn on</button></div></div>`;
    return `${head('Rent reminders', { back: 'more', sub: esc(LH.remindWords(r)) })}
      ${status}
      <section class="section"><div class="section-head"><h2>When to remind</h2></div>
      <div class="list">
        ${remindSwitches(r, 'toggleReminder')}
      </div>
      <div class="small muted mt-s">These are the usual days for every tenant. To give one tenant different days, open the tenant and tap Edit.</div></section>
      ${own.length ? `<section class="section"><div class="section-head"><h2>Tenants with their own days</h2></div><div class="list">${own.map((t) => `<button class="row" data-action="editTenant" data-id="${esc(t.id)}"><span class="avatar">${initials(t.name)}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${esc(LH.remindWords(LH.remindClean(t.remind)))}</div></div>${icon('chev', 'chev')}</button>`).join('')}</div></section>` : ''}
      <section class="section"><div class="section-head"><h2>What your tenants get</h2></div><div class="card pad small prose"><strong>With the Android app:</strong> their own phone reminds them by itself on these days. They can change the days on their phone.

<strong>Without the app:</strong> you get the reminder with the message already written. You tap WhatsApp or SMS to send it.</div></section>
      ${sample ? `<section class="section"><div class="section-head"><h2>Preview</h2></div>
        <div class="card pad"><div class="prose small">${esc(reminderFor(sample))}</div></div>
      </section>` : ''}`;
  };
  /* ---------- Step-by-step helper ----------
     Instead of a big form, the app asks one question at a time, like a chat, and shows everything
     before saving ("Is this correct?"). No AI and no internet: it all happens on the phone.
     Flows: add a tenant, record a payment, send reminders. Each step can be answered by tapping a
     choice or typing; a wrong answer gets a plain explanation and the same question again. */
  const freeSpaces = (pid) => state.units.filter((u) => u.propertyId === pid && !tenantIn(u)).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const propsWithSpace = () => liveProps().filter((p) => freeSpaces(p.id).length);
  // Everyone who owes or is late, tenants who moved out owing included, so the counts match Home.
  const owingTenants = () => state.tenants.filter((t) => acct(t).balance > 0).sort((a, b) => acct(b).balance - acct(a).balance);
  const lateTenants = () => lateList().map((s) => s.t);
  const daysAgo = (n) => iso(LH.addDays(T(), -n));
  const amountOf = (v) => { const n = Number(String(v).replace(/[k,\s]/gi, '')); return Math.round(n * 100) / 100; };

  const HELPERS = {
    /* ---- Add a new tenant ---- */
    tenant: {
      title: 'Add a tenant',
      start: () => (propsWithSpace().length ? null : {
        text: liveProps().length ? 'All your houses and rooms have tenants now. Add a property or more rooms first.' : 'You have no property yet. Add your property first, then add tenants.',
        after: [{ label: 'Add a property', main: true, run: () => startHelper('property') }],
      }),
      intro: "Let's add your tenant. I will ask one question at a time.",
      steps: [
        { key: 'first', type: 'text', ask: () => 'What is the first name?', placeholder: 'e.g. John',
          check: (v) => (/^[A-Za-z][A-Za-z' -]{0,39}$/.test(v) ? null : 'Type only the first name, in letters. Example: John'), fix: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
        { key: 'last', type: 'text', ask: (a) => `What is ${a.first}'s last name?`, placeholder: 'e.g. Banda',
          check: (v) => (/^[A-Za-z][A-Za-z' -]{0,39}$/.test(v) ? null : 'Type only the last name, in letters. Example: Banda'), fix: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
        { key: 'phone', type: 'phone', ask: (a) => `What is ${a.first}'s phone line? The number ${a.first} pays rent from.`, placeholder: 'e.g. 0977 123 456',
          check: (v) => { const p = LH.cleanPhone(v); if (p.length !== 10 || !LH.network(p)) return 'That is not a full phone number. Type all 10 numbers. Example: 0977 123 456'; const other = activeTenants().find((t) => LH.cleanPhone(t.phone) === p || (t.lines || []).includes(p)); return other ? `${other.name} already has this line. Check the number.` : null; },
          fix: (v) => LH.cleanPhone(v), show: (v) => LH.prettyPhone(v) },
        { key: 'momoName', type: 'text', ask: (a) => `When ${a.first} sends money from this line, what name does the message show? It is the name the line is registered in.`, placeholder: 'e.g. JOHN BANDA',
          choices: (a) => [{ value: `${a.first} ${a.last}`.toUpperCase(), label: `${a.first} ${a.last}`, sub: 'the same name' }],
          check: (v) => (/^[A-Za-z][A-Za-z' .-]{1,59}$/.test(v) ? null : 'Type the name as it shows on the money message. Example: JOHN BANDA'), fix: (v) => v.replace(/\s+/g, ' ').trim().toUpperCase() },
        { key: 'property', type: 'choice', ask: (a) => `Which property will ${a.first} live in?`,
          auto: () => (propsWithSpace().length === 1 ? propsWithSpace()[0].id : undefined), autoSay: (a) => `${a.first} goes to ${byId(state.properties, a.property).name}. It is your only property with space.`,
          choices: () => propsWithSpace().map((p) => ({ value: p.id, label: p.name, sub: `${freeSpaces(p.id).length} free` })), show: (v) => byId(state.properties, v).name, clears: ['space', 'rentOk', 'rent'] },
        { key: 'space', type: 'choice', ask: (a) => `Which ${helperSpaceWord(byId(state.properties, a.property))} will ${a.first} rent?`,
          auto: (a) => (freeSpaces(a.property).length === 1 ? freeSpaces(a.property)[0].id : undefined), autoSay: (a) => `${byUnit(a.space).label} is the only free one, so ${a.first} goes there.`,
          choices: (a) => freeSpaces(a.property).map((u) => ({ value: u.id, label: u.label, sub: `${money(rateNow(u).rent)} a ${perLabel(u)}` })), show: (v) => byUnit(v).label, clears: ['rentOk', 'rent'] },
        { key: 'rentOk', type: 'choice', ask: (a) => { const u = byUnit(a.space); return `The rent for ${u.label} is ${money(rateNow(u).rent)} a ${perLabel(u)}. Will ${a.first} pay this?`; },
          choices: (a) => [{ value: 'yes', label: `Yes, ${money(rateNow(byUnit(a.space)).rent)}` }, { value: 'no', label: 'No, a different amount' }], show: (v) => (v === 'yes' ? 'Yes' : 'A different amount'), clears: ['rent'] },
        { key: 'rent', type: 'number', when: (a) => a.rentOk === 'no', ask: (a) => `How much will ${a.first} pay a ${perLabel(byUnit(a.space))}?`, placeholder: 'e.g. 1500',
          check: (v) => { const n = amountOf(v); return n > 0 && n < 10000000 ? null : 'That is not an amount. Type the rent in numbers. Example: 1500'; }, fix: amountOf, show: (v) => money(v) },
        { key: 'dueDay', type: 'choice', ask: (a) => (byUnit(a.space).period === 'term' ? `On which date does ${a.first} pay, when a term starts?` : `On which date of the month does ${a.first} pay?`), allowText: 'Another date (1 to 31)',
          choices: () => [1, 5, 10, 15, 25, 30].map((d) => ({ value: d, label: ordinal(d) })),
          check: (v) => { const n = Math.round(Number(String(v).replace(/\D/g, ''))); return n >= 1 && n <= 31 ? null : 'Type a date from 1 to 31. Example: 30'; }, fix: (v) => Math.round(Number(String(v).replace(/\D/g, ''))), show: (v) => `The ${ordinal(v)}` },
        { key: 'since', type: 'date', ask: (a) => `Last question. When does ${a.first} move in?`,
          choices: () => { const t = T(), next1 = iso(new Date(t.getFullYear(), t.getMonth() + 1, 1)); return [{ value: iso(t), label: 'Today' }, { value: next1, label: `1 ${LH.fmtFormal(parse(next1)).split(' ').slice(1).join(' ')}` }]; },
          check: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? null : 'Choose a date.'), show: (v) => LH.fmtFormal(parse(v)) },
      ],
      summary: (a) => { const u = byUnit(a.space), rent = a.rentOk === 'no' ? a.rent : rateNow(u).rent; return [
        ['Name', `${a.first} ${a.last}`, 'first'], ['Phone line', LH.prettyPhone(a.phone), 'phone'], ['Name on the line', a.momoName, 'momoName'], ['Lives in', `${u.label}, ${byId(state.properties, a.property).name}`, 'space'],
        ['Rent', `${money(rent)} a ${perLabel(u)}`, 'rentOk'], ['Pays on', u.period === 'term' ? `The ${ordinal(a.dueDay)}, when a term starts` : `The ${ordinal(a.dueDay)} of every month`, 'dueDay'], ['Moves in', LH.fmtFormal(parse(a.since)), 'since'],
        ['Reminded', LH.remindWords(reminderSettings()), null]]; },
      save(a) {
        const u = byUnit(a.space);
        if (!u || tenantIn(u)) throw new Error(`${u ? u.label : 'That place'} was just taken. Choose another one.`);
        const t = { id: LH.uid('t'), name: `${a.first} ${a.last}`, phone: a.phone, lines: [], momoName: a.momoName };
        state.tenants.push(t);
        LH.startTenancy(state, t, u.id, a.since, { dueDay: a.dueDay, every: Math.max(1, Number(u.every) || 1), deposit: 0 });
        // The rent the landlord gave counts from the start of the tenant's first rent period (every period
        // uses the rent in force on its first day), unless someone else rented this space in that period.
        let rentNote = '';
        if (a.rentOk === 'no') {
          const s0 = parse(a.since); let m0 = s0.getMonth(); if (u.period === 'term') m0 -= m0 % 4;
          const start = iso(new Date(s0.getFullYear(), m0, 1));
          const shared = (state.tenancies || []).some((x) => x.unitId === u.id && x.tenantId !== t.id && (x.moveOut || '9999-12-31') >= start);
          const r = LH.rateAt(u, parse(start));
          LH.setRate(u, shared ? a.since : start, a.rent, r.service);
          if (shared) rentNote = ` The new rent of ${money(a.rent)} starts from the next rent period, because the last tenant's rent for this ${perLabel(u)} used the old amount.`;
        }
        inviteData(t);
        log(`Added ${t.name} to ${u.label}, ${byId(state.properties, u.propertyId).name}`);
        save();
        return { text: `Done. ${t.name} is added to ${u.label}.${rentNote} Do you want to send ${a.first} a welcome message with the link to the app?`,
          after: [{ label: `Yes, send ${a.first} a welcome message`, main: true, run: () => inviteSheet(t.id, true) }, { label: `Open ${a.first}'s page`, run: () => go('tenant/' + t.id) }, { label: 'Add another tenant', run: () => startHelper('tenant') }] };
      },
      form: (pre) => addTenantSheet(pre && pre.space),
    },

    /* ---- Add a new property ---- */
    property: {
      title: 'Add a property',
      intro: "Let's add your property. I will ask one question at a time.",
      steps: [
        { key: 'kind', type: 'choice', ask: () => 'What kind of property is it?',
          choices: () => [{ value: 'flats', label: 'Flats or houses' }, { value: 'boarding', label: 'Boarding house', sub: 'rooms shared by students' }, { value: 'shops', label: 'Shops' }],
          show: (v) => ({ flats: 'Flats or houses', boarding: 'Boarding house', shops: 'Shops' }[v]), clears: ['count', 'beds', 'same', 'rent', 'rents', 'every'] },
        { key: 'name', type: 'text', ask: () => 'What is the name of the property?', placeholder: 'e.g. Chelstone Flats',
          check: (v) => (v.length >= 2 && v.length <= 60 ? (liveProps().some((p) => p.name.toLowerCase() === v.toLowerCase()) ? 'You already have a property with this name. Type another name.' : null) : 'Type a name for the property. Example: Chelstone Flats') },
        { key: 'area', type: 'text', ask: (a) => `Where is ${a.name}?`, placeholder: 'e.g. Chelstone, Lusaka',
          check: (v) => (v.length >= 2 && v.length <= 80 ? null : 'Type the area and town. Example: Chelstone, Lusaka') },
        { key: 'count', type: 'number', ask: (a) => (a.kind === 'boarding' ? `How many rooms does ${a.name} have?` : a.kind === 'shops' ? `How many shops are there?` : `How many flats or houses are there?`), placeholder: 'e.g. 4',
          choices: () => [1, 2, 3, 4, 6, 8].map((n) => ({ value: n, label: String(n) })),
          check: (v) => { const n = Math.round(Number(String(v).replace(/\D/g, ''))); return n >= 1 && n <= 60 ? null : 'Type a number from 1 to 60. Example: 4'; }, fix: (v) => Math.round(Number(String(v).replace(/\D/g, ''))), show: (v) => String(v), clears: ['rents'] },
        { key: 'beds', type: 'number', when: (a) => a.kind === 'boarding', ask: () => 'How many students share one room?', placeholder: 'e.g. 2',
          choices: () => [1, 2, 3, 4].map((n) => ({ value: n, label: String(n) })),
          check: (v) => { const n = Math.round(Number(String(v).replace(/\D/g, ''))); return n >= 1 && n <= 20 ? null : 'Type a number from 1 to 20. Example: 2'; }, fix: (v) => Math.round(Number(String(v).replace(/\D/g, ''))), show: (v) => String(v) },
        { key: 'same', type: 'choice', when: (a) => a.count > 1, ask: (a) => (a.kind === 'boarding' ? 'Do all the students pay the same rent?' : a.kind === 'shops' ? 'Do all the shops pay the same rent?' : 'Do all the flats or houses pay the same rent?'),
          choices: () => [{ value: 'yes', label: 'Yes, the same' }, { value: 'no', label: 'No, it is different' }], show: (v) => (v === 'yes' ? 'Yes, the same' : 'No, it is different'), clears: ['rent', 'rents'] },
        { key: 'rent', type: 'number', when: (a) => a.count === 1 || a.same === 'yes', ask: (a) => (a.kind === 'boarding' ? 'How much does each student pay for one term?' : a.count === 1 ? `How much is the rent for one month?` : `How much is the rent for each one, for one month?`), placeholder: 'e.g. 1500',
          check: (v) => { const n = amountOf(v); return n > 0 && n < 10000000 ? null : 'That is not an amount. Type the rent in numbers. Example: 1500'; }, fix: amountOf, show: (v) => money(v) },
        { key: 'rents', type: 'number', when: (a) => a.count > 1 && a.same === 'no', multi: (a) => a.count,
          ask: (a) => { const i = (a.rents || []).length; return `How much rent for ${roomWord({ kind: a.kind })} ${i + 1}${a.kind === 'boarding' ? ', for each student for one term' : ', for one month'}?`; }, placeholder: 'e.g. 1500',
          check: (v) => { const n = amountOf(v); return n > 0 && n < 10000000 ? null : 'That is not an amount. Type the rent in numbers. Example: 1500'; }, fix: amountOf, show: (v) => money(v) },
        { key: 'every', type: 'choice', when: (a) => a.kind !== 'boarding', ask: () => 'How often do tenants pay rent?',
          choices: () => [{ value: 1, label: 'Every month' }, { value: 3, label: 'Every 3 months' }, { value: 6, label: 'Every 6 months' }, { value: 12, label: 'Once a year' }],
          show: (v) => ({ 1: 'Every month', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Once a year' }[v]) },
      ],
      rentsOf: (a) => (a.count === 1 || a.same === 'yes' ? Array.from({ length: a.count }, () => a.rent) : a.rents),
      summary(a) {
        const word = roomWord({ kind: a.kind }), rents = this.rentsOf(a);
        const what = a.kind === 'boarding' ? `${a.count} room${a.count === 1 ? '' : 's'}, ${a.beds} student${a.beds === 1 ? '' : 's'} each (${a.count * a.beds} places)` : `${a.count} ${a.kind === 'shops' ? (a.count === 1 ? 'shop' : 'shops') : a.count === 1 ? 'flat or house' : 'flats or houses'}`;
        const rentText = rents.every((r) => r === rents[0]) ? `${money(rents[0])} ${a.kind === 'boarding' ? 'per student, each term' : 'each, a month'}` : rents.map((r, i) => `${word} ${i + 1}: ${money(r)}`).join(', ');
        return [['Kind', { flats: 'Flats or houses', boarding: 'Boarding house', shops: 'Shops' }[a.kind], 'kind'], ['Name', a.name, 'name'], ['Location', a.area, 'area'], ['Has', what, 'count'],
          ['Rent', rentText, a.count > 1 ? 'same' : 'rent'], ...(a.kind !== 'boarding' ? [['Pays', { 1: 'Every month', 3: 'Every 3 months', 6: 'Every 6 months', 12: 'Once a year' }[a.every], 'every']] : [])];
      },
      save(a) {
        const p = { id: LH.uid('P'), name: a.name, area: a.area, kind: a.kind };
        state.properties.push(p);
        const rents = this.rentsOf(a), flats = oneEach(p);
        for (let i = 0; i < a.count; i++) {
          const room = { id: LH.uid('rm'), propertyId: p.id, name: `${roomWord(p)} ${i + 1}` };
          state.rooms.push(room);
          addSpaces(room, p, flats ? 1 : a.beds, rents[i], 0, 1);
          if (flats && a.every > 1) unitsIn(room).forEach((u) => { u.every = a.every; });
        }
        log(`Added ${p.name} with ${a.count} ${flats ? placeWord(p, a.count) : a.count === 1 ? 'room' : 'rooms'}`);
        save();
        return { text: `Done. ${p.name} is added. Do you want to add a tenant now?`,
          after: [{ label: 'Yes, add a tenant', main: true, run: () => startHelper('tenant', { property: p.id }) }, { label: `Open ${p.name}`, run: () => go('property/' + p.id) }, { label: 'Add another property', run: () => startHelper('property') }] };
      },
      form: () => addPropertySheet(),
    },

    /* ---- Send a notice ---- */
    notice: {
      title: 'Send a notice',
      start: () => (activeTenants().length ? null : { text: 'You have no tenants yet, so there is nobody to send a notice to.', after: [{ label: 'Set up a new tenant', main: true, run: () => startHelper('tenant') }] }),
      intro: "Let's send a notice to your tenants. I will ask one question at a time.",
      steps: [
        { key: 'to', type: 'choice', ask: () => 'Who should get the notice?',
          choices: () => [{ value: 'all', label: 'All my tenants', sub: `${activeTenants().length} tenants` }, ...(liveProps().filter((p) => tenantsAt(p.id).length).length > 1 ? [{ value: 'property', label: 'Tenants in one property' }] : []), { value: 'one', label: 'One tenant' }],
          show: (v) => ({ all: 'All my tenants', property: 'Tenants in one property', one: 'One tenant' }[v]), clears: ['property', 'tenant', 'about'] },
        { key: 'property', type: 'choice', when: (a) => a.to === 'property', ask: () => 'Which property?',
          choices: () => liveProps().filter((p) => tenantsAt(p.id).length).map((p) => ({ value: p.id, label: p.name, sub: `${tenantsAt(p.id).length} tenant${tenantsAt(p.id).length === 1 ? '' : 's'}` })), show: (v) => byId(state.properties, v).name },
        { key: 'tenant', type: 'choice', when: (a) => a.to === 'one', ask: () => 'Which tenant? Tap their name, or type it.', allowText: 'Type a name',
          choices: () => activeTenants().slice(0, 8).map((t) => ({ value: t.id, label: t.name, sub: unitOf(t).label })),
          match: (v) => { const words = String(v).toLowerCase().split(/\s+/).filter(Boolean); return activeTenants().filter((t) => words.every((w) => t.name.toLowerCase().includes(w))); },
          show: (v) => byId(state.tenants, v).name },
        { key: 'about', type: 'choice', ask: () => 'What is the notice about?',
          choices: (a) => [{ value: 'service', label: 'Water or power will be off' }, { value: 'increase', label: 'Rent is going up' }, ...(a.to === 'one' ? [{ value: 'late', label: 'Rent is late' }, { value: 'vacate', label: 'They must move out' }] : []), { value: 'general', label: 'Something else' }],
          show: (v) => ({ service: 'Water or power will be off', increase: 'Rent is going up', late: 'Rent is late', vacate: 'They must move out', general: 'Something else' }[v]) },
      ],
      ids: (a) => (a.to === 'all' ? activeTenants() : a.to === 'property' ? tenantsAt(a.property) : [byId(state.tenants, a.tenant)]).map((t) => t.id),
      summary(a) {
        const to = a.to === 'all' ? `All my tenants (${activeTenants().length})` : a.to === 'property' ? `Everyone at ${byId(state.properties, a.property).name} (${tenantsAt(a.property).length})` : byId(state.tenants, a.tenant).name;
        return [['To', to, 'to'], ['About', { service: 'Water or power will be off', increase: 'Rent is going up', late: 'Rent is late', vacate: 'They must move out', general: 'Something else' }[a.about], 'about'], ['Then', 'You read the notice, change the words in [brackets], and tap Send', null]];
      },
      confirmWord: 'Yes, write the notice',
      save(a) {
        const ids = this.ids(a);
        setTimeout(() => newNoticeSheet({ tpl: a.about, audience: ids, tenant: a.to === 'one' ? a.tenant : undefined }), 50);
        return { text: 'The notice is written and open. Change the words in [brackets] to your own details, then tap Send.', after: [{ label: 'Back to Home', run: () => go('home') }] };
      },
      form: () => newNoticeSheet({}),
    },

    /* ---- Record a payment ---- */
    payment: {
      title: 'Record a payment',
      start: () => (activeTenants().length ? null : { text: "You don't have any tenants yet. Add a tenant first.", after: [{ label: 'Add a new tenant', main: true, run: () => startHelper('tenant') }] }),
      intro: "Let's record a payment. I will ask you one question at a time.",
      steps: [
        { key: 'tenant', type: 'choice', ask: () => 'Who paid? Tap their name, or type it.', allowText: 'Type a name',
          choices: () => { const owe = owingTenants().filter((t) => !t.ended), rest = activeTenants().filter((t) => !owe.includes(t)); return [...owe, ...rest].slice(0, 8).map((t) => ({ value: t.id, label: t.name, sub: acct(t).balance > 0 ? `owes ${money(acct(t).balance)}` : unitOf(t).label })); },
          match: (v) => { const words = String(v).toLowerCase().split(/\s+/).filter(Boolean); const hits = activeTenants().filter((t) => words.every((w) => t.name.toLowerCase().includes(w))); return hits; },
          show: (v) => byId(state.tenants, v).name },
        { key: 'amount', type: 'number', ask: (a) => { const t = byId(state.tenants, a.tenant), x = acct(t); return `How much did ${first(t.name)} pay?${x.balance > 0 ? ` ${first(t.name)} owes ${money(x.balance)}.` : ''}`; }, placeholder: 'e.g. 1500',
          choices: (a) => { const x = acct(byId(state.tenants, a.tenant)), out = []; if (x.balance > 0) out.push({ value: x.balance, label: `${money(x.balance)}`, sub: 'all they owe' }); if (x.per && x.per !== x.balance) out.push({ value: x.per, label: money(x.per), sub: 'one rent payment' }); return out; },
          check: (v) => { const n = amountOf(v); return n > 0 && n < 10000000 ? null : "That doesn't look like an amount. How much did they pay? Example: 1500"; }, fix: amountOf, show: (v) => money(v) },
        { key: 'method', type: 'choice', ask: () => 'How did they pay?',
          choices: () => ['Cash', 'MTN MoMo', 'Airtel Money', 'Zamtel Kwacha', 'Bank transfer'].map((m) => ({ value: m, label: m })), show: (v) => v },
        { key: 'date', type: 'date', ask: () => 'When did they pay?', max: () => iso(T()),
          choices: () => [{ value: iso(T()), label: 'Today' }, { value: daysAgo(1), label: 'Yesterday' }],
          check: (v) => (!/^\d{4}-\d{2}-\d{2}$/.test(v) ? 'Please choose a date.' : v > iso(T()) ? "That date hasn't come yet. When did they pay?" : null), show: (v) => LH.fmtFormal(parse(v)) },
        { key: 'ref', type: 'text', when: (a) => a.method !== 'Cash', optional: true, ask: (a) => `Do you have the ${a.method === 'Bank transfer' ? 'bank' : a.method} transaction ID? You can skip this.`, placeholder: 'e.g. CI261123.1847.B10004',
          check: (v) => (String(v).length <= 60 ? null : 'That is too long for a transaction ID.'), show: (v) => v || 'Skipped' },
      ],
      summary: (a) => { const t = byId(state.tenants, a.tenant); return [['From', t.name, 'tenant'], ['Amount', money(a.amount), 'amount'], ['Paid by', a.method, 'method'], ['Date', LH.fmtFormal(parse(a.date)), 'date'], ...(a.method !== 'Cash' ? [['Transaction ID', a.ref || 'None', 'ref']] : [])]; },
      save(a) {
        const t = byId(state.tenants, a.tenant);
        const p = addPayment({ tenantId: t.id, amount: a.amount, date: a.date, method: a.method, ref: (a.ref || '').trim(), by: 'landlord', byName: me().name, status: 'confirmed' });
        const x = acct(t);
        return { text: `Done. ${money(a.amount)} from ${t.name} is recorded. Receipt ${p.receipt}. ${x.balance > 0 ? `${first(t.name)} still owes ${money(x.balance)}.` : x.balance < 0 ? `${first(t.name)} has paid ${money(-x.balance)} ahead.` : `${first(t.name)}'s rent is fully paid.`}`,
          after: [{ label: `Send ${first(t.name)} the receipt on WhatsApp`, main: true, href: LH.waLink(t.phone, receiptMessage(t, p)) }, { label: 'Record another payment', run: () => startHelper('payment') }, { label: 'Open the receipt', run: () => receiptSheet(p.id) }] };
      },
      form: (pre) => recordPaymentSheet(pre && pre.tenant),
    },

    /* ---- Send reminders ---- */
    remind: {
      title: 'Send reminders',
      start: () => (owingTenants().length ? null : { text: 'Good news: nobody owes rent right now, so there is nobody to remind.', after: [{ label: 'Back to Home', main: true, run: () => go('home') }] }),
      intro: "Let's send rent reminders. Each tenant gets a polite message with their own amount.",
      steps: [
        { key: 'who', type: 'choice', ask: () => 'Who do you want to remind?',
          choices: () => { const late = lateTenants(), owe = owingTenants(), out = []; if (late.length) out.push({ value: 'late', label: `Everyone who is late (${late.length})`, sub: money(sum(late, (t) => acct(t).overdue)) }); if (owe.length !== late.length) out.push({ value: 'owing', label: `Everyone who owes (${owe.length})`, sub: money(sum(owe, (t) => acct(t).balance)) }); out.push({ value: 'one', label: 'Choose one tenant' }); return out; },
          show: (v) => ({ late: 'Everyone who is late', owing: 'Everyone who owes', one: 'One tenant' }[v]), clears: ['tenant'] },
        { key: 'tenant', type: 'choice', when: (a) => a.who === 'one', ask: () => 'Which tenant? Tap their name, or type it.', allowText: 'Type a name',
          choices: () => owingTenants().slice(0, 8).map((t) => ({ value: t.id, label: t.name, sub: `owes ${money(acct(t).balance)}` })),
          match: (v) => { const words = String(v).toLowerCase().split(/\s+/).filter(Boolean); return activeTenants().filter((t) => words.every((w) => t.name.toLowerCase().includes(w))); },
          show: (v) => byId(state.tenants, v).name },
      ],
      list: (a) => (a.who === 'late' ? lateTenants() : a.who === 'owing' ? owingTenants() : [byId(state.tenants, a.tenant)]),
      summary(a) { const ts = this.list(a); return [['Reminders for', ts.length === 1 ? ts[0].name : `${ts.length} tenants`, 'who'], ['Owed in total', money(sum(ts, (t) => Math.max(0, acct(t).balance))), null], ['Sent by', 'You, on WhatsApp or SMS', null]]; },
      confirmWord: 'Yes, open the reminders',
      save(a) {
        const ts = this.list(a);
        setTimeout(() => remindSheet(ts.map((t) => t.id)), 50);
        return { text: `The reminders are open. Tap WhatsApp or SMS for each one to send it.`, after: [{ label: 'Back to Home', run: () => go('home') }] };
      },
      form: () => remindSheet(owingTenants().map((t) => t.id)),
    },
  };
  const byUnit = (id) => byId(state.units, id);
  const tenantsAt = (pid) => activeTenants().filter((t) => unitOf(t) && unitOf(t).propertyId === pid);
  const helperSpaceWord = (p) => (p.kind === 'shops' ? 'shop' : p.kind === 'boarding' ? 'room or bed space' : 'flat or house');

  /* ---------- Hub Assistant (it was called Hubbot) ----------
     The step-by-step helper's name. Its logo is a white H in a burgundy chat bubble. The H button (with
     the name under it) floats above the bottom bar for landlords; tapping it opens Hub Assistant's quick options. */
  // The logo pictures: icons/hubbot*.webp for the light look, icons/hubbot*-dark.webp (the glowing one)
  // for the dark look. Both are in the page; CSS shows the one that matches, so it swaps as soon as the look changes.
  const hubbotLogo = (size = 48) => `<span class="hubbot-logo"><img class="hb-light" src="icons/hubbot.webp" width="${size}" height="${size}" alt="" aria-hidden="true"><img class="hb-dark" src="icons/hubbot-dark.webp" width="${size}" height="${size}" alt="" aria-hidden="true" loading="lazy"></span>`;
  const HUBBOT_OPTIONS = [
    ['property', 'building', 'Set up a new property', 'Flats, houses, a boarding house or shops'],
    ['tenant', 'user', 'Set up a new tenant', 'Put a tenant in one of your properties'],
    ['payment', 'wallet', 'Record a payment', 'A tenant paid you'],
    ['remind', 'bell', 'Send rent reminders', 'Choose who gets one'],
    ['notice', 'notice', 'Send a notice to tenants', 'Water, power, rent changes and more'],
  ];
  function hubbotSheet() {
    openSheet(`<div class="hubbot-head">${hubbotLogo(52)}<div class="grow"><h2>Hub Assistant</h2><div class="small muted">Hi! What would you like to do? I will ask you one question at a time.</div></div><button class="icon-btn plain" data-action="closeSheet" aria-label="Close">${icon('x')}</button></div>
      <div class="helper-choices">${HUBBOT_OPTIONS.map(([flow, ic, label, sub]) => `<button class="helper-choice hubbot-option" data-action="hubbotGo" data-flow="${flow}"><span class="at-icon">${icon(ic)}</span><span class="grow"><span>${label}</span><small>${sub}</small></span>${icon('chev', 'chev')}</button>`).join('')}</div>`);
  }
  // The big "one question at a time" button at the top of Tenants and Properties.
  const helperStart = (flow, ic, title, sub) => `<button class="helper-start" data-action="helper" data-flow="${flow}">${hubbotLogo(40)}<span class="grow"><strong>${title}</strong><span>${sub}</span></span>${icon('chev', 'chev')}</button>`;
  let helper = null;
  /* Speaking answers (Android app only). The phone turns speech into words itself, with no internet:
     nothing is sent anywhere. Phones that can't do that, and the website, show no microphone. */
  let voiceOK = false;
  if (window.LHNative && window.LHNative.voice) window.LHNative.voice.available().then((v) => { voiceOK = v; if (route()[0] === 'helper' && helper) renderHelper(); });
  const VOICE_ERRORS = {
    nothing: "I didn't hear anything. Tap the microphone and speak again.",
    denied: 'Landlord Hub needs your OK to use the microphone. Tap the microphone again and choose Allow.',
    language: "Your phone can't understand English speech without the internet yet. Type your answer instead.",
    unavailable: "Speaking answers doesn't work on this phone. Type your answer instead.",
  };
  async function helperListen() {
    if (!helper || helper.listening || !voiceOK) return;
    const s = helper.step; if (!s || helper.phase !== 'ask') return;
    helper.listening = true; helper.err = ''; renderHelper();
    let said = '';
    try { said = String(await window.LHNative.voice.listen()).trim(); }
    catch (e) { helper.listening = false; if (e && e.code !== 'busy') helper.err = VOICE_ERRORS[e && e.code] || "Voice didn't work. Type your answer instead."; return renderHelper(); }
    helper.listening = false;
    if (!said) { helper.err = VOICE_ERRORS.nothing; return renderHelper(); }
    const field = document.getElementById('helper-in');
    if (field && s.type !== 'date') {
      // Put what was heard in the box, so the landlord can check it and tap Next.
      field.value = s.type === 'phone' || s.type === 'number' ? said.replace(/[^\d.,\s]/g, '').trim() || said : said;
      renderHelperVoice(); field.focus(); return;
    }
    // Only buttons to choose from: pick the one whose words were said.
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const heard = norm(said), labels = (helper.choiceLabels || []).map(norm);
    let i = labels.findIndex((l) => l === heard);
    if (i < 0) i = labels.findIndex((l) => l && (heard.includes(l) || l.includes(heard)));
    if (i >= 0) return answerHelper(helper.choiceValues[i], helper.choiceLabels[i]);
    helper.err = `I heard "${said}". Tap one of the answers, or speak again.`; renderHelper();
  }
  function newHelper(id, preset) {
    const H = HELPERS[id];
    helper = { id, ans: { ...(preset || {}) }, preset: preset || {}, log: [], hist: [], step: null, phase: 'ask', after: [], err: '' };
    helper.log.push({ hub: true, text: H.intro });
    const stop = H.start && H.start();
    if (stop) { helper.log = [{ hub: true, text: stop.text }]; helper.phase = 'done'; helper.after = stop.after || []; return; }
    advanceHelper();
  }
  function startHelper(id, preset) {
    newHelper(id, preset);
    if (route()[0] === 'helper' && route()[1] === id) render(); else go('helper/' + id);
  }
  // Moves to the next question that still needs an answer (filling in any that answer themselves).
  function advanceHelper() {
    const H = HELPERS[helper.id], a = helper.ans;
    for (const s of H.steps) {
      if (s.when && !s.when(a)) continue;
      if (s.multi ? (a[s.key] || []).length >= s.multi(a) : a[s.key] !== undefined) continue;
      if (s.auto) { const v = s.auto(a); if (v !== undefined) { a[s.key] = v; helper.log.push({ hub: true, text: s.autoSay(a) }); continue; } }
      helper.step = s; helper.phase = 'ask';
      helper.log.push({ hub: true, text: s.ask(a) });
      helper.hist.push({ key: s.key, logAt: helper.log.length });
      return;
    }
    helper.step = null; helper.phase = 'summary';
    helper.log.push({ hub: true, text: 'Perfect. Here is what I have:', summary: true });
  }
  function answerHelper(value, label) {
    const s = helper.step; if (!s || helper.phase !== 'ask') return;
    let v = typeof value === 'string' ? value.trim() : value;
    if (v === '' && s.optional) { helper.ans[s.key] = ''; helper.log.push({ me: true, text: 'Skip' }); helper.err = ''; advanceHelper(); return renderHelper(); }
    if (s.match && typeof v === 'string' && !byId(state.tenants, v)) {
      const hits = s.match(v);
      helper.log.push({ me: true, text: v });
      if (hits.length === 1) v = hits[0].id;
      else { helper.err = hits.length ? `More than one tenant matches "${v}". Tap the right one.` : `I can't find a tenant called "${v}". Check the spelling, or tap their name.`; helper.matches = hits.map((t) => t.id); return renderHelper(); }
    } else helper.log.push({ me: true, text: label || (s.show ? s.show(s.fix ? s.fix(v) : v) : String(v)) });
    const problem = s.check && s.check(v, helper.ans);
    if (problem) { helper.err = problem; return renderHelper(); }
    helper.err = ''; helper.matches = null;
    const val = s.fix ? s.fix(v) : v;
    if (s.multi) helper.ans[s.key] = [...(helper.ans[s.key] || []), val];
    else { helper.ans[s.key] = val; (s.clears || []).forEach((k) => delete helper.ans[k]); }
    advanceHelper();
    renderHelper();
  }
  const helperCanGoBack = () => helper && (helper.phase === 'summary' ? helper.hist.length >= 1 : helper.phase === 'ask' && helper.hist.length >= 2);
  // Back: forget the last answer and ask that question again.
  function helperBack() {
    if (helper.phase === 'done') return;
    if (helper.phase === 'ask' && helper.hist.length) helper.hist.pop(); // the question on screen now
    const h = helper.hist.pop();
    if (!h) return;
    const H = HELPERS[helper.id], idx = H.steps.findIndex((s) => s.key === h.key);
    H.steps.slice(idx).forEach((s, i) => {
      if (s.key in helper.preset) return;
      if (i === 0 && s.multi && (helper.ans[s.key] || []).length) { helper.ans[s.key] = helper.ans[s.key].slice(0, -1); if (!helper.ans[s.key].length) delete helper.ans[s.key]; }
      else delete helper.ans[s.key];
    });
    helper.log.length = h.logAt - 1; helper.err = ''; helper.matches = null;
    advanceHelper(); renderHelper();
  }
  function helperChange(key) {
    const H = HELPERS[helper.id], s = H.steps.find((x) => x.key === key); if (!s) return;
    delete helper.ans[key]; (s.clears || []).forEach((k) => delete helper.ans[k]);
    helper.log.push({ me: true, text: 'Change something' });
    advanceHelper(); renderHelper();
  }
  function saveHelper() {
    const H = HELPERS[helper.id];
    helper.log.push({ me: true, text: 'Yes' });
    try {
      const res = H.save(helper.ans);
      helper.log.push({ hub: true, text: res.text }); helper.after = res.after || []; helper.phase = 'done';
    } catch (e) { helper.log.push({ hub: true, text: e.message || 'That could not be saved.' }); helper.phase = 'summary'; }
    renderHelper();
  }

  function helperHTML() {
    const H = HELPERS[helper.id], a = helper.ans;
    const lines = helper.log.map((m) => {
      if (m.me) return `<div class="bubble mine">${esc(m.text)}</div>`;
      const sumRows = m.summary ? `<div class="helper-summary">${H.summary(a).map(([k, v]) => `<div class="helper-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}</div><div class="helper-q">Is this correct?</div>` : '';
      return `<div class="bubble theirs"><span class="helper-hub">${hubbotLogo(18)}Hub Assistant</span>${esc(m.text)}${sumRows}</div>`;
    });
    if (helper.err) lines.push(`<div class="bubble theirs helper-err" role="alert"><span class="helper-hub">${hubbotLogo(18)}Hub Assistant</span>${esc(helper.err)}</div>`);
    return `<div class="thread">${lines.join('')}</div>`;
  }
  function helperInputHTML() {
    const H = HELPERS[helper.id], a = helper.ans, s = helper.step;
    const big = (attrs, label, sub, main) => `<button class="helper-choice${main ? ' main' : ''}" ${attrs}><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    if (helper.phase === 'done') {
      return `<div class="helper-choices">${helper.after.map((x, i) => x.href ? `<a class="helper-choice${x.main ? ' main' : ''}" href="${x.href}" target="_blank" rel="noopener"><span>${esc(x.label)}</span></a>` : big(`data-action="helperAfter" data-i="${i}"`, x.label, '', x.main)).join('')}${big('data-action="helperClose"', 'Done', '')}</div>`;
    }
    if (helper.phase === 'summary') {
      const rows = H.summary(a).filter((r) => r[2]);
      return `<div class="helper-choices">${big('data-action="helperSave"', H.confirmWord || 'Yes, save', '', true)}
        <details class="helper-change"><summary class="helper-choice"><span>No, change something</span></summary>
        <div class="helper-choices">${rows.map(([k, v, key]) => big(`data-action="helperChange" data-k="${key}"`, `Change ${k.toLowerCase()}`, v)).join('')}</div></details></div>`;
    }
    if (!s) return '';
    const choices = helper.matches ? helper.matches.map((id) => ({ value: id, label: byId(state.tenants, id).name, sub: unitOf(byId(state.tenants, id)).label })) : (s.choices ? s.choices(a) : []);
    const picks = choices.map((c, i) => big(`data-action="helperPick" data-i="${i}"`, c.label, c.sub, false)).join('');
    helper.choiceValues = choices.map((c) => c.value);
    helper.choiceLabels = choices.map((c) => c.label);
    const typed = s.type !== 'choice' || s.allowText;
    const mic = voiceOK;
    const micButton = `<button type="button" class="btn helper-mic${helper.listening ? ' on' : ''}" data-action="helperListen" aria-label="${helper.listening ? 'Listening' : 'Speak your answer'}">${icon('mic', 'sm')}</button>`;
    const kind = s.type === 'number' ? 'type="text" inputmode="decimal"' : s.type === 'phone' ? 'type="tel" inputmode="tel"' : s.type === 'date' ? `type="date"${s.max ? ` max="${s.max(a)}"` : ''}` : 'type="text" autocapitalize="words"';
    const ph = s.type === 'date' ? '' : `placeholder="${esc(s.placeholder || s.allowText || 'Type your answer')}"`;
    return `${picks ? `<div class="helper-choices">${picks}</div>` : ''}
      ${typed ? `<form class="helper-type" data-form="helperAnswer" autocomplete="off">${s.type === 'date' && picks ? '<label class="small muted" for="helper-in">Or choose a date</label>' : ''}
        <div class="helper-type-row"><input id="helper-in" class="input" name="v" ${kind} ${ph} aria-label="${esc(s.ask(a))}" ${s.type === 'date' ? '' : 'maxlength="60"'}>
        ${mic && s.type !== 'date' ? micButton : ''}<button class="btn primary" type="submit">Next</button></div></form>` : ''}
      ${mic && !typed ? `<button class="btn block mt-s helper-say${helper.listening ? ' on' : ''}" data-action="helperListen">${icon('mic', 'sm')}${helper.listening ? 'Listening… speak now' : 'Say your answer'}</button>` : ''}
      ${helper.listening && typed ? '<div class="small muted mt-s helper-listening" role="status">Listening… speak now</div>' : ''}
      ${s.optional ? `<button class="btn ghost block mt-s" data-action="helperSkip">Skip</button>` : ''}`;
  }
  function renderHelperVoice() { const m = document.querySelector('.helper-mic'); if (m) m.classList.toggle('on', !!helper.listening); const l = document.querySelector('.helper-listening'); if (l && !helper.listening) l.remove(); }
  function renderHelper() {
    const box = document.getElementById('helper-log'), inp = document.getElementById('helper-input');
    if (!box || !inp) return render();
    box.innerHTML = helperHTML(); inp.innerHTML = helperInputHTML();
    const back = document.getElementById('helper-back'); if (back) back.hidden = !helperCanGoBack();
    const field = document.getElementById('helper-in');
    if (field && matchMedia('(min-width: 700px)').matches) field.focus();
    const last = box.querySelector('.bubble:last-child'); if (last) last.scrollIntoView({ block: 'nearest' });
    inp.scrollIntoView({ block: 'nearest' });
  }
  L.helper = function (id) {
    if (!HELPERS[id]) id = 'tenant';
    if (!helper || helper.id !== id) newHelper(id);
    const H = HELPERS[id];
    return `${head(H.title, { back: 'home', sub: 'Hub Assistant · one question at a time', action: `<button class="btn sm" id="helper-back" data-action="helperBack" ${helperCanGoBack() ? '' : 'hidden'}>${icon('back', 'sm')}Back</button>` })}
      <div id="helper-log" class="helper-log">${helperHTML()}</div>
      <div id="helper-input" class="helper-input">${helperInputHTML()}</div>
      ${H.form ? `<div class="helper-form-link"><button class="btn ghost sm" data-action="helperForm">Prefer a form? Fill in the form instead</button></div>` : ''}`;
  };

  /* ---------- Rent reminders for the landlord (Android app) ----------
     The phone shows a notification 3 days before rent is due, on the due day and 3 days late (and
     weekly after that, if chosen) for tenants who still owe it. Tapping it opens the reminder to send,
     ready-written; nothing goes to a tenant until the landlord taps Send. Turned on per phone. */
  const RENT_NOTES = 'landlordhub.rentnotify', RENT_NOTE_IDS = 'landlordhub.rentnotifyids';
  const rentNotesOn = () => !!(window.LHNative && window.LHNative.notify) && session && session.role === 'landlord' && !session.member && lsGet(RENT_NOTES) === '1';
  // The schedule (shared by the landlord's devices). Older records had "5 days before"; the weekly one starts off.
  const reminderSettings = () => LH.remindUpgrade(state.reminders || (state.reminders = {}));
  // The days a tenant chose for their own phone; until they choose, the days their landlord set.
  const MY_REMIND = 'landlordhub.myremind.';
  function myRemind() {
    let own = null; try { own = JSON.parse(lsGet(MY_REMIND + session.id)); } catch (e) {}
    return own ? LH.remindClean(own) : LH.remindFor(session.member ? state.landlord.remindDays || null : reminderSettings(), myTenant());
  }
  // How many days ahead a tenant's bell starts to show the next rent.
  const remindAhead = () => { const on = myRemind(); return Math.max(0, ...LH.REMIND_DAYS.filter((x) => x.days < 0 && on[x.key]).map((x) => -x.days)); };
  // The days as tick boxes (add / edit a tenant).
  const remindBoxes = (on) => `<div class="seg remind-days">${LH.REMIND_DAYS.map((d) => `<label><input type="checkbox" name="remindDay" value="${d.key}" ${on[d.key] ? 'checked' : ''}><span>${d.name}</span></label>`).join('')}</div>`;
  function readRemind(f) {
    if (f.get('remindMode') !== 'own') return null;
    const picked = f.getAll('remindDay'), on = {};
    LH.REMIND_DAYS.forEach((d) => { on[d.key] = picked.includes(d.key); });
    return on;
  }
  const setRemind = (t, f) => { const own = readRemind(f); if (own) t.remind = own; else delete t.remind; };
  // Tenants whose reminder day has come and who haven't been sent one since.
  function remindersDue() {
    const seen = new Set(), out = [];
    owingForReminders().sort((a, b) => a.due - b.due).forEach((x) => {
      if (seen.has(x.id)) return; seen.add(x.id);
      const since = LH.remindSince(x.on, x.due, T());
      if (since && !((state.remindedAt || {})[x.id] >= iso(since))) out.push(x.id);
    });
    return out;
  }
  // Every rent period still unpaid, now or in the next two months, with what's left to pay on it.
  // Payments (and any credit) count against the oldest period first, exactly as on the tenant's page,
  // so a tenant who is behind is still reminded about their next rent too.
  function owingForReminders(only) {
    const today = T(), ahead = LH.addDays(today, 62), from = LH.addDays(today, -70);
    const out = [];
    (only ? [only] : activeTenants()).forEach((t) => {
      const on = LH.remindFor(only ? null : reminderSettings(), t);
      const a = LH.account(state, t, ahead), u = unitOf(t), pr = u && propOf(u);
      const place = `${u ? u.label : 'their home'}${pr ? ', ' + pr.name : ''}`;
      (a.periods || []).forEach((p) => {
        const left = Math.round((p.amount - (p.paidAmt || 0)) * 100) / 100;
        if (p.state !== 'paid' && left > 0.009 && p.due >= from) out.push({ id: t.id, name: t.name, place, amount: left, due: p.due, on });
      });
    });
    return out;
  }
  /* The tenant's own phone reminds them by itself, 5 and 3 days before rent is due (or on the days they choose).
     On as soon as the phone allows notifications, unless they turned it off. */
  const TEN_NOTES = 'landlordhub.tenantnotify';
  let noteAllowed = false;
  const tenantNotesOn = () => !!(window.LHNative && window.LHNative.notify) && session && session.role === 'tenant' && noteAllowed && lsGet(TEN_NOTES) !== '0';
  function tenantNotesCard(onHome) {
    const native = !!(window.LHNative && window.LHNative.notify), on = tenantNotesOn(), days = LH.remindWords(myRemind());
    if (onHome && (!native || on || lsGet(TEN_NOTES) === '0')) return '';
    if (!native) return `<div class="card pad link-card"><span class="at-icon">${icon('bell')}</span><div class="grow"><strong>Reminders under the bell</strong><div class="small muted">Your next rent shows under the bell on these days. In the Android app, your phone also reminds you by itself, even when the app is closed.</div></div></div>`;
    return `<div class="card pad link-card ${on ? 'ok' : ''}"><span class="at-icon">${icon(on ? 'check' : 'bell')}</span><div class="grow"><strong>${on ? 'On: this phone reminds you about rent' : 'Let this phone remind you about rent'}</strong>
      <div class="small muted">${esc(days)}, at 9:00. Once you've paid, it stops until the next rent.</div>
      ${on ? '<button class="btn sm mt-s" data-action="tenantNotesOff">Turn off</button>' : '<button class="btn primary sm mt-s" data-action="tenantNotesOn">Turn on</button>'}</div></div>`;
  }
  let rentNotesTimer = null;
  function scheduleRentNotes(soon) {
    clearTimeout(rentNotesTimer);
    rentNotesTimer = setTimeout(async () => {
      const N = window.LHNative && window.LHNative.notify;
      if (!N) return;
      let old = []; try { old = JSON.parse(lsGet(RENT_NOTE_IDS) || '[]'); } catch (e) {}
      try {
        await N.cancel(old); lsSet(RENT_NOTE_IDS, '[]');
        let plan = [];
        if (rentNotesOn()) plan = LH.planRentReminders(owingForReminders(), reminderSettings(), new Date(), money, 60);
        else if (session && session.role === 'tenant' && me()) {
          const was = tenantNotesOn(); noteAllowed = (await N.status().catch(() => 'denied')) === 'granted';
          if (was !== tenantNotesOn()) setTimeout(render, 0);
          if (tenantNotesOn() && !myTenant().ended) plan = LH.planRentReminders(owingForReminders(myTenant()).map((x) => ({ ...x, on: null })), myRemind(), new Date(), money, 60, true);
        }
        plan = plan.slice(0, 60);
        if (!plan.length) return;
        await N.schedule(plan.map((x) => ({ id: x.id, at: x.at, title: x.title, body: x.body, extra: { remind: x.ids, kind: x.kind } })));
        lsSet(RENT_NOTE_IDS, JSON.stringify(plan.map((x) => x.id)));
      } catch (e) { console.warn('Landlord Hub reminders:', e); }
    }, soon ? 300 : 2000);
  }
  // Tapped: open the ready-written reminders for those who still owe.
  function openRentNote(extra) {
    if (session && session.role === 'tenant') { location.hash = '#/home'; return; }
    if (!session || session.role !== 'landlord' || !extra || !Array.isArray(extra.remind)) return;
    const owing = new Set(owingForReminders().map((x) => x.id)); // includes rent that isn't due yet
    const ids = extra.remind.filter((id) => owing.has(id));
    location.hash = '#/home';
    if (!ids.length) return toast('Everyone in that reminder has paid. Nothing to send.');
    setTimeout(() => remindSheet(ids), 250);
  }
  async function turnOnRentNotes() {
    const N = window.LHNative && window.LHNative.notify; if (!N) return;
    let st = await N.status().catch(() => 'denied');
    if (st !== 'granted') st = await N.allow().catch(() => 'denied');
    if (st !== 'granted') return toast('Notifications are blocked. Allow them for Landlord Hub in your phone settings, then try again.');
    lsSet(RENT_NOTES, '1'); reminderSettings(); save();
    log('Turned on rent reminders on this phone');
    scheduleRentNotes(true); render();
    toast("On. You'll be reminded before rent is due and when it's late.");
  }
  if (window.LHNative && window.LHNative.notify) window.LHNative.notify.onTap((extra) => openRentNote(extra));

  function reminderFor(t) {
    const a = acct(t), u = a.unit;
    return LH.reminderText({
      name: t.name, amount: money(a.nextAmount || a.per), unit: u.label,
      due: a.dueDate, late: a.daysLate > 0, signoff: signoffFor(t), phone: LH.prettyPhone(payTo(state.landlord)),
      link: payLinkFor(t),
    });
  }

  L.caretakers = function () {
    return `${head('Caretakers', { back: 'more', action: `<button class="btn primary sm" data-action="inviteCaretaker">${icon('plus', 'sm')}Invite</button>` })}
      <div class="list">${state.caretakers.map((c) => `<div class="row static"><span class="avatar">${initials(c.name)}</span><div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${LH.prettyPhone(c.phone)} · ${c.propertyIds.map((id) => esc((byId(state.properties, id) || NO_PROP).name)).join(', ')}</div></div></div>`).join('') || '<div class="empty">No caretakers yet.</div>'}</div>
      <section class="section"><div class="section-head"><h2>What caretakers can do</h2></div>
        <div class="card pad"><dl class="kv" style="grid-template-columns:auto 1fr">
          ${[['check', 'Record cash payments. The receipt shows in the app for you and the tenant'], ['check', 'See tenants and balances for their properties only'], ['check', 'Update repair requests'], ['x', 'See reports, payouts or other properties'], ['x', 'Edit or delete payments']].map(([i, txt]) => `<dt style="color:${i === 'check' ? 'var(--paid)' : 'var(--faint)'}">${icon(i, 'sm')}</dt><dd style="text-align:left;font-weight:450">${txt}</dd>`).join('')}
        </dl></div>
      </section>`;
  };

  L.activity = function () {
    const ev = [
      ...state.payments.filter((p) => p.status !== 'rejected' && p.kind !== 'correction').map((p) => {
        const t = byId(state.tenants, p.tenantId);
        const name = t ? t.name : 'a past tenant', who = p.by === 'tenant' ? name : p.byName || 'Landlord Hub';
        const text = p.status === 'pending' ? `${name} reported paying ${money(p.amount)} (${p.method}) — waiting for confirmation`
          : p.by === 'tenant' ? `Paid ${money(p.amount)} by ${p.method}` : `Recorded ${money(p.amount)} ${String(p.method || '').toLowerCase()} from ${name}`;
        return { date: p.date, who, text, ic: p.method === 'Cash' ? 'cash' : 'wallet', at: p.at || 0 };
      }),
      ...state.activity.map((a) => ({ ...a, ic: 'clock', at: a.at || 0 })),
    ].filter((e) => session.role !== 'caretaker' || e.who === me().name)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.at - a.at)).slice(0, 60);
    return `${head('Activity log', { back: session.role === 'landlord' ? 'more' : '', sub: 'Every change is recorded with who made it' })}
      <div class="list">${ev.map((e) => `<div class="row static" style="align-items:flex-start"><span class="tile neutral">${icon(e.ic)}</span><div class="grow"><div class="title" style="white-space:normal;font-weight:500">${esc(e.text)}</div><div class="meta">${esc(e.who)} · ${fmtDate(parse(e.date))}</div></div></div>`).join('') || '<div class="empty">Nothing yet.</div>'}</div>`;
  };

  L.privacy = function () { return privacyView('more'); };
  function privacyView(back) {
    const w = me(), role = session.role;
    return `${head('Account & privacy', { back })}
      <div class="card pad" style="display:flex;gap:14px;align-items:center"><span class="avatar lg">${initials(w.name)}</span><div><div style="font-weight:650;font-size:17px">${esc(w.name)}</div><div class="small muted">${LH.prettyPhone(w.phone)}${w.email ? ' · ' + esc(w.email) : ''}</div></div></div>
      ${role === 'landlord' ? `<section class="section"><div class="list">
        <div class="row static"><span class="tile neutral">${icon('wallet')}</span><div class="grow"><div class="title">Payout wallet</div><div class="meta">${LH.wallet(LH.network(payTo(w)))} · ${LH.prettyPhone(payTo(w))}</div></div></div>
        <div class="row static"><span class="tile neutral">${icon('building')}</span><div class="grow"><div class="title">${esc(w.business || 'No business name')}</div><div class="meta">Business name on your receipts</div></div></div>
        <button class="row" data-action="momoNames"><span class="tile neutral">${icon('sms')}</span><div class="grow"><div class="title">Names on your MoMo and Airtel lines</div><div class="meta">${(w.momoNames || []).length ? esc(w.momoNames.join(', ')) : 'Add them so tenants\' payments to you are recognised'}</div></div>${icon('chev', 'chev')}</button>
      </div></section>` : ''}
      <section class="section"><div class="section-head"><h2>Signing in</h2></div><div class="list">
        <div class="row static"><span class="tile neutral">${icon('phone')}</span><div class="grow"><div class="title">Phone number and one-time code</div><div class="meta">No password to remember</div></div></div>
        ${pinReady ? `<button class="row" data-action="pinSheet"><span class="tile neutral">${icon('key')}</span><div class="grow"><div class="title">PIN on this phone</div><div class="meta">${getPin() ? 'Asked each time the app opens' : 'Keep others using this phone out of your records'}</div></div><span class="pill ${getPin() ? 'paid' : ''}">${getPin() ? 'On' : 'Off'}</span></button>` : ''}
      </div></section>
      <section class="section"><div class="section-head"><h2>Your data</h2></div><div class="list">
        <button class="row" data-action="showPrivacy"><span class="tile neutral">${icon('file')}</span><div class="grow"><div class="title">Privacy notice</div><div class="meta">What we collect and why</div></div>${icon('chev', 'chev')}</button>
        <button class="row" data-action="exportMine"><span class="tile neutral">${icon('download')}</span><div class="grow"><div class="title">Download my data</div><div class="meta">A copy of everything we hold about you</div></div></button>
        <button class="row" data-action="deleteMe"><span class="tile neutral" style="color:var(--overdue)">${icon('x')}</span><div class="grow"><div class="title" style="color:var(--overdue)">Delete my account</div><div class="meta">Erase the records on this phone</div></div></button>
      </div></section>
      <div class="small faint mt" style="padding:0 2px">Landlord Hub keeps only names, phone numbers and rent records. It never asks for an NRC, passport or TPIN.</div>`;
  }

  /* =====================================================================
     TENANT
     ===================================================================== */
  const TN = {};
  const myTenant = () => byId(state.tenants, session.id);

  TN.home = function () {
    const t = myTenant(), a = acct(t), u = a.unit, p = propOf(u);
    const cur = a.current;
    const owe = a.balance > 0;
    const recent = [...a.payments].reverse().slice(0, 3);
    const latest = myNotices(t)[0];
    const pend = state.payments.filter((x) => x.tenantId === t.id && x.status === 'pending');
    const pr = promiseOf(t), thread = threadOf(t.id), rec = LH.rentRecord(state, t, T());
    const lf = esc(first(state.landlord.name));
    return `${head(`Hello, ${first(t.name)}`, { sub: `${esc(u.label)} · ${esc(p.name)}` })}
      <div class="card balance-card">
        <div class="between"><div class="label">${owe ? 'You owe' : 'Your balance'}</div>${pill(a)}</div>
        <div class="big">${owe ? money(a.balance) : 'K0'}</div>
        <div class="muted small">${owe ? (a.daysLate ? `Was due ${fmtDate(a.dueDate)} · ${a.daysLate} days late` : `Due ${fmtDate(a.dueDate)}`) : (a.aheadUntil ? `You've paid up to ${a.aheadUntil}. Thank you!` : `All paid. Next rent due ${fmtDate(a.dueDate)}.`)}</div>
        <button class="btn primary block lg mt" data-action="pay">${owe ? `Pay ${money(a.balance)}` : 'Pay in advance'}</button>
        ${canPastePay(t) ? `<a class="btn block mt-s" href="#/pay/${esc(t.payCode)}">${icon('sms', 'sm')}I've paid: paste the message</a>` : ''}
        ${owe ? (pr
          ? `<div class="banner">${icon('clock', 'sm')}<span>You told ${lf} you'll pay ${pr.past ? 'by' : 'on'} ${LH.fmtLong(pr.date)}. <button class="link-btn" data-action="replyRent">Change</button></span></div>`
          : `<button class="btn ghost block mt-s" data-action="replyRent">${icon('chat', 'sm')}Can't pay today? Tell ${lf} when</button>`) : ''}
        ${pend.length ? `<div class="banner">${icon('clock', 'sm')}<span>${money(sum(pend, (x) => x.amount))} you reported is waiting for ${esc(first(state.landlord.name))} to confirm.</span></div>` : ''}
      </div>
      ${(() => { const c = tenantNotesCard(true); return c ? `<div class="mt">${c}</div>` : ''; })()}
      <div class="cols"><div class="col">
      ${a.periods.filter((p) => p.state !== 'paid').length > 1 ? `<section class="section"><div class="section-head"><h2>What you owe</h2></div><div class="card pad">${rentSum(a)}</div></section>` : cur ? `<section class="section"><div class="section-head"><h2>${esc(cur.label)}</h2></div>
        <div class="card pad"><dl class="kv">
          <dt>Rent</dt><dd>${money(cur.rent)}</dd>
          ${cur.service ? `<dt>${esc(u.serviceName || 'Service charge')}</dt><dd>${money(cur.service)}</dd>` : ''}
          <dt>Paid</dt><dd>${money(cur.paidAmt || 0)}</dd>
          <dt class="total">Left to pay</dt><dd class="total">${money(Math.max(0, cur.amount - (cur.paidAmt || 0)))}</dd>
        </dl></div></section>` : ''}
      <section class="section"><div class="section-head"><h2>Recent receipts</h2><a href="#/receipts">See all</a></div>
        <div class="list">${recent.map((x) => paymentRow(x, { self: true })).join('') || '<div class="empty">No payments yet.</div>'}</div>
      </section>
      ${rec.total ? `<section class="section"><div class="section-head"><h2>Your rent record</h2></div>
        <a class="card pad link-card" href="#/reference" style="color:inherit"><span class="at-icon">${icon('shield')}</span><div class="grow"><strong>Paid on time ${rec.onTime} of ${rec.total} ${plural(rec.word, rec.total)}</strong><div class="small muted">Share your rent reference with a landlord you want to rent from next.</div></div>${icon('chev', 'chev')}</a>
      </section>` : ''}
      </div><div class="col">
      <section class="section"><div class="section-head"><h2>Messages</h2>${thread.length > 3 ? `<button class="link-btn" data-action="conversation" data-id="${esc(t.id)}">See all</button>` : ''}</div>
        <div class="card pad">${thread.length ? threadHTML(t.id, 'tenant', 3) : `<div class="small muted">Reply to a notice, or tell ${lf} when you'll pay. No need to call.</div>`}
          <button class="btn block mt" data-action="writeLandlord">${icon('chat', 'sm')}Write to ${lf}</button></div>
      </section>
      ${latest ? `<section class="section"><div class="section-head"><h2>Latest notice</h2><a href="#/notices">All notices</a></div>
        <button class="list row" data-action="viewNotice" data-id="${esc(latest.id)}" style="align-items:flex-start"><span class="tile">${icon('notice')}</span><div class="grow"><div class="title">${esc(latest.title)}</div><div class="notice-body">${esc(latest.body)}</div><div class="meta mt-s">${fmtDay(parse(latest.date))}</div></div></button>
      </section>` : ''}
      <section class="section"><div class="section-head"><h2>Your landlord</h2></div>
        <div class="card pad"><div style="display:flex;gap:12px;align-items:center"><span class="avatar">${initials(state.landlord.name)}</span><div><div style="font-weight:600">${esc(state.landlord.name)}</div><div class="small muted">${LH.prettyPhone(state.landlord.phone)}</div></div></div>
        <div class="btn-row mt"><a class="btn sm" href="tel:+${LH.intl(state.landlord.phone)}">${icon('phone', 'sm')}Call</a><a class="btn sm" href="${LH.waLink(state.landlord.phone, `Hello ${first(state.landlord.name)}, this is ${t.name} from ${u.label}. `)}" target="_blank" rel="noopener">${icon('chat', 'sm')}WhatsApp</a></div></div>
      </section>
      </div></div>`;
  };
  function myNotices(t) {
    const pid = unitOf(t).propertyId;
    return state.notices.filter((n) => n.audience === 'all' || n.audience === pid || n.audience === t.id || (Array.isArray(n.audience) && n.audience.includes(t.id))).sort((a, b) => (a.date < b.date ? 1 : -1));
  }
  TN.reminders = function () {
    const on = myRemind(), own = lsGet(MY_REMIND + session.id);
    return `${head('Rent reminders', { back: 'account', sub: esc(LH.remindWords(on)) })}
      ${tenantNotesCard()}
      <section class="section"><div class="section-head"><h2>When to remind me</h2>${own ? '<button class="link-btn" data-action="myReminderReset">Use the usual days</button>' : ''}</div>
      <div class="list">${remindSwitches(on, 'toggleMyReminder')}</div>
      <div class="small muted mt-s">These days are for your phone only.</div></section>`;
  };
  TN.reference = function () { return referenceView(myTenant(), 'home'); };
  TN.receipts = function () {
    const t = myTenant(), a = acct(t);
    return `${head('Receipts', { sub: `${LH.standing(a.payments).length} payments · ${money(a.paid)} in total` })}
      <div class="list">${[...a.payments].reverse().map((x) => paymentRow(x, { self: true })).join('') || '<div class="empty">No payments yet.</div>'}</div>`;
  };
  TN.notices = function () {
    const list = myNotices(myTenant());
    return `${head('Notices', { sub: `From ${esc(state.landlord.name)}` })}
      <div class="list">${list.map((n) => `<button class="row" data-action="viewNotice" data-id="${esc(n.id)}" style="align-items:flex-start"><span class="tile">${icon('notice')}</span><div class="grow"><div class="title">${esc(n.title)}</div><div class="notice-body">${esc(n.body)}</div><div class="meta mt-s">${fmtDay(parse(n.date))}</div></div></button>`).join('') || '<div class="empty">No notices yet.</div>'}</div>`;
  };
  TN.requests = function () {
    const list = state.requests.filter((r) => r.tenantId === session.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    return `${head('Repairs', { sub: 'Report something that needs fixing', action: `<button class="btn primary sm" data-action="newRequest">${icon('plus', 'sm')}New</button>` })}
      <div class="list">${list.map(requestRow).join('') || '<div class="empty">Nothing reported. Tap New if something needs fixing.</div>'}</div>`;
  };
  TN.account = function () { return tenantSmsCard() + `<section class="section"><div class="list"><a class="row" href="#/reminders"><span class="tile">${icon('bell')}</span><div class="grow"><div class="title">Rent reminders</div><div class="meta">${esc(LH.remindWords(myRemind()))}</div></div>${icon('chev', 'chev')}</a></div></section>` + privacyView('') + textSizeCard() + demoControls(); };

  /* =====================================================================
     CARETAKER
     ===================================================================== */
  const C = {};
  const myCare = () => byId(state.caretakers, session.id);
  const careTenants = () => activeTenants().filter((t) => myCare().propertyIds.includes(unitOf(t).propertyId));

  C.home = function () {
    const c = myCare(), t = T();
    const mine = LH.standing(state.payments).filter((p) => p.by === 'caretaker' && p.byName === c.name && p.status === 'confirmed');
    const today = sum(mine.filter((p) => p.date === iso(t)), (p) => p.amount);
    const month = sum(mine.filter((p) => parse(p.date).getMonth() === t.getMonth() && parse(p.date).getFullYear() === t.getFullYear()), (p) => p.amount);
    const late = careTenants().map((x) => ({ t: x, a: acct(x) })).filter((s) => s.a.balance > 0).sort((x, y) => y.a.daysLate - x.a.daysLate);
    return `${head(`Hello, ${first(c.name)}`, { sub: c.propertyIds.map((id) => esc((byId(state.properties, id) || NO_PROP).name)).join(' · ') })}
      <button class="btn primary block lg" data-action="recordPayment">${icon('cash')}Record cash payment</button>
      <div class="stats two mt raised" data-collapse>
        <div class="card stat" data-short="Today"><div class="label">You collected today</div><div class="value">${money(today)}</div></div>
        <div class="card stat" data-short="This month"><div class="label">This month</div><div class="value">${money(month)}</div></div>
      </div>
      <section class="section"><div class="section-head"><h2>Still to pay</h2></div>
        <div class="list">${late.map((s) => tenantRow(s.t, { href: 'tenants' })).join('') || '<div class="empty">Everyone has paid.</div>'}</div>
      </section>
      <div class="banner">${icon('info', 'sm')}<span>When you record cash, ${esc(first(state.landlord.name))} and the tenant can both see the receipt in the app.</span></div>`;
  };
  C.tenants = function () {
    const list = careTenants();
    return `${head('Tenants', { sub: `${list.length} tenants` })}
      <div class="list">${list.map((t) => { const a = acct(t); return `<button class="row" data-action="recordPayment" data-id="${esc(t.id)}"><span class="avatar">${initials(t.name)}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${esc(where(t))}</div></div><div class="end">${pill(a)}<span class="small muted num">${a.balance > 0 ? money(a.balance) : ''}</span></div></button>`; }).join('')}</div>
      <div class="small faint mt" style="padding:0 2px">Tap a tenant to record a cash payment.</div>`;
  };
  C.activity = function () { return L.activity(); };
  // Repairs at the caretaker's properties: tap one to mark it in progress or done.
  C.requests = function () {
    const order = { open: 0, progress: 1, done: 2 };
    const mine = new Set(careTenants().map((t) => t.id));
    const props = new Set(myCare().propertyIds);
    const list = state.requests.filter((r) => mine.has(r.tenantId) || props.has(r.propertyId)).sort((a, b) => order[a.status] - order[b.status] || (a.date < b.date ? 1 : -1));
    return `${head('Repairs', { sub: 'At the properties you look after. Tap one to update it.' })}
      <div class="list">${list.map(requestRow).join('') || '<div class="empty">No repairs reported.</div>'}</div>`;
  };
  C.account = function () { return privacyView('') + textSizeCard() + demoControls(); };

  /* =====================================================================
     SHEETS
     ===================================================================== */
  function recordPaymentSheet(tenantId) {
    const isCare = session.role === 'caretaker';
    const pool = isCare ? careTenants() : activeTenants();
    const t = tenantId ? byId(state.tenants, tenantId) : null;
    const a = t ? acct(t) : null;
    const amt = a ? (a.balance > 0 ? a.balance : a.per) : '';
    const methods = isCare ? ['Cash'] : ['Cash', 'MTN MoMo', 'Airtel Money', 'Zamtel Kwacha', 'Bank transfer'];
    openSheet(`${sheetHead(isCare ? 'Record cash payment' : 'Record a payment')}
      ${isCare ? '' : `<button type="button" class="btn block sms-cta" data-action="smsPay">${icon('sms', 'sm')}Paid by MoMo or Airtel? Paste their SMS instead</button>`}
      <form data-form="recordPayment" autocomplete="off">
        <label class="field"><span class="label">Tenant</span>
          <select class="input" name="tenant" required data-input="payTenant">
            <option value="">Choose a tenant</option>
            ${pool.map((x) => { const xa = acct(x); return `<option value="${esc(x.id)}" ${t && t.id === x.id ? 'selected' : ''}>${esc(x.name)} — ${esc(unitOf(x).label)}${xa.balance > 0 ? ' · owes ' + money(xa.balance) : ''}</option>`; }).join('')}
          </select></label>
        <label class="field"><span class="label">Amount</span>
          <div class="input-group"><span class="prefix">K</span><input class="input big" name="amount" type="number" inputmode="decimal" min="1" step="0.01" required value="${amt}" data-input="payAmount"></div></label>
        <div class="quick chips" id="pay-quick" aria-label="Quick amounts">${quickAmounts(t, amt)}</div>
        <div class="help" id="pay-help" style="margin:-6px 0 16px">${payHelp(t, amt)}</div>
        ${isCare ? '<input type="hidden" name="method" value="Cash">' : `<div class="field"><span class="label">How did they pay?</span><div class="seg">${methods.map((m, i) => `<label><input type="radio" name="method" value="${m}" ${i === 0 ? 'checked' : ''}><span>${m}</span></label>`).join('')}</div></div>`}
        <div class="btn-row">
          <label class="field" style="flex:1"><span class="label">Date</span><input class="input" type="date" name="date" value="${iso(T())}" max="${iso(T())}" required></label>
          <label class="field" style="flex:1.3"><span class="label">Reference <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="ref" maxlength="60" placeholder="e.g. MP2411…"></label>
        </div>
        <button class="btn primary block lg" type="submit">${icon('check')}Save payment</button>
      </form>`);
  }
  /* ---------- Payments from mobile money messages ----------
     The landlord pastes (or, on Android, shares) the "money received" SMS from MTN MoMo or
     Airtel Money. Each message is matched to a tenant by any of their phone lines and recorded
     against their rent straight away. Anything unclear is shown for the landlord to decide. */
  function tenantByLine(phone) {
    if (!phone) return null;
    // Two tenants sharing a line: the number alone can't say who paid, so the landlord chooses.
    const hits = activeTenants().filter((t) => LH.cleanPhone(t.phone) === phone || (t.lines || []).some((l) => LH.cleanPhone(l) === phone));
    return hits.length === 1 ? hits[0] : null;
  }
  function tenantByName(name) {
    if (!name) return null;
    const words = name.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const has = (n) => { const tn = String(n || '').toLowerCase(); return words.length && words.every((w) => tn.includes(w)); };
    const hits = activeTenants().filter((t) => has(t.momoName) || has(t.name));
    return hits.length === 1 ? hits[0] : null;
  }
  const smsKey = (m) => (m.ref ? 'ref:' + m.ref.toUpperCase() : `x:${m.phone}|${m.amount}|${m.date}`);
  function alreadyRecorded(m) {
    const k = smsKey(m);
    return state.payments.some((p) => p.status === 'confirmed' && (p.smsKey === k || refTaken(p, m.ref)));
  }
  const refTaken = (p, ref) => !!ref && [p.ref, p.smsTxn].some((x) => x && String(x).toUpperCase() === String(ref).toUpperCase());
  const nearSame = (p, x, days) => p.tenantId === x.tenantId && Math.abs(p.amount - x.amount) < 0.005 && Math.abs(LH.daysBetween(parse(p.date), parse(x.date))) <= days;
  /* Money that came in for a tenant, from its message. If the tenant already told the landlord about this
     payment, that one is confirmed, so it is counted once; otherwise a new payment is recorded. */
  function recordFromSms(t, m, byName) {
    const date = m.date && m.date <= iso(T()) ? m.date : iso(T()), want = { tenantId: t.id, amount: m.amount, date };
    const told = state.payments.filter((p) => p.status === 'pending' && nearSame(p, want, 3))
      .sort((a, b) => refTaken(b, m.ref) - refTaken(a, m.ref) || (a.at || 0) - (b.at || 0))[0];
    const wallet = LH.wallet(m.net || LH.network(state.landlord.phone));
    if (!told) return addPayment({ ...want, method: wallet, ref: m.ref || '', by: 'landlord', byName, status: 'confirmed', smsKey: smsKey(m), fromSms: true });
    Object.assign(told, { status: 'confirmed', receipt: nextReceipt(told.date), at: Date.now(), verified: 'sms', smsTxn: m.ref || '', smsKey: smsKey(m) });
    if (!told.ref) told.ref = m.ref || '';
    save(); return told;
  }
  function smsSheet(prefill = '') {
    openSheet(`${sheetHead('Record from a payment SMS')}
      <form data-form="readSms" autocomplete="off">
        <div class="invite-hero"><span class="at-icon">${icon('sms')}</span><div><strong>Paste the message MTN MoMo or Airtel Money sent you</strong><div class="muted small">In your messages, press and hold the payment SMS, tap Copy, then paste it here. You can paste several at once.</div></div></div>
        <label class="field mt"><span class="sr">Payment messages</span><textarea class="input" name="sms" required placeholder="e.g. You have received ZMW 2,000.00 from BWALYA MWANSA 0954410987 … Transaction ID: 7845123690" style="min-height:150px">${esc(prefill)}</textarea></label>
        <button class="btn primary block lg" type="submit">${icon('check')}Read and record</button>
        <p class="small faint mt">Money is matched to a tenant by any of their phone lines. Payments already recorded are skipped.</p>
      </form>`);
  }
  /* Messages to tenants are formal and signed by the property's management, never with the
     landlord's own name: "Kabulonga Flats Management", or "The Management" across several properties. */
  function signoffFor(t) {
    const u = t && unitOf(t), pr = u && propOf(u);
    return pr && pr.name ? `${pr.name} Management` : 'The Management';
  }
  function signoffForMany(ids) {
    const props = new Set((ids || []).map((id) => { const x = byId(state.tenants, id), u = x && unitOf(x); return u ? u.propertyId : null; }));
    if (props.size !== 1) return 'The Management';
    const pr = byId(state.properties, [...props][0]);
    return pr && pr.name ? `${pr.name} Management` : 'The Management';
  }
  // The acknowledgement the landlord can send with one tap after a payment is recorded.
  function receiptMessage(t, p) {
    const a = acct(t), when = LH.fmtFormal(parse(p.date));
    const bal = a.balance > 0 ? `Outstanding balance: ${money(a.balance)}.` : a.balance < 0 ? `Your account is in credit by ${money(-a.balance)}.` : 'Your rent account is fully paid up.';
    return `Dear ${t.name},\n\nRE: PAYMENT RECEIVED – ${unitOf(t).label.toUpperCase()}\n\nWe acknowledge receipt of ${money(p.amount)} towards your rent, paid on ${when}.\nReceipt number: ${p.receipt}\n\n${bal}\n\nThank you for your payment.\n\nYours faithfully,\n${signoffFor(t)}`;
  }
  function smsResults(found, auto) {
    const done = [], ask = [], dup = [];
    const batch = [];
    found.forEach((m) => {
      if (alreadyRecorded(m)) return dup.push(m);
      const t = tenantByLine(m.phone);
      // Messages that didn't come straight from MTN MoMo / Airtel Money (shared from another app, or texted
      // from an ordinary number) could be fake, so the landlord checks them first.
      if (m.unverified) return ask.push({ m, guess: t || tenantByName(m.name) });
      if (t) {
        const p = recordFromSms(t, m, me().name);
        batch.push(p.id); done.push({ m, t, p });
      } else ask.push({ m, guess: tenantByName(m.name) });
    });
    if (done.length) {
      log(`Recorded ${done.length} payment${done.length === 1 ? '' : 's'} from mobile money messages`);
      save();
      const now = T(), total = sum(done.filter((x) => { const d = parse(x.p.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }), (x) => x.p.amount);
      if (total) { const to = monthStats(now.getFullYear(), now.getMonth()).received; moneyIn = { amount: total, from: to - total, to }; }
    }
    ui.smsAsk = ask;
    const line = (m) => `${money(m.amount)} · ${LH.wallet(m.net || LH.network(state.landlord.phone))}${m.ref ? ` · Ref ${esc(m.ref)}` : ''}`;
    setSheet(`${sheetHead(done.length ? (auto ? 'Rent received by MoMo / Airtel' : 'Payments recorded') : auto ? 'Money received' : 'Messages read')}
      ${done.length ? `<section class="sms-group"><h3>${icon('check', 'sm')}Recorded (${done.length})</h3>${auto ? '<p class="small muted">Read from your MoMo and Airtel messages and taken off what each tenant owes.</p>' : ''}<div class="list">${done.map(({ m, t, p }) => `<div class="row-wrap"><button class="row" data-action="receipt" data-id="${esc(p.id)}"><span class="tile">${icon('wallet')}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${line(m)}</div><div class="meta">From ${LH.prettyPhone(m.phone)} · receipt ${esc(p.receipt)}</div></div></button><a class="btn sm" href="${LH.waLink(t.phone, receiptMessage(t, p))}" target="_blank" rel="noopener" aria-label="Send ${esc(first(t.name))} a thank-you on WhatsApp">${icon('chat', 'sm')}Thank</a></div>`).join('')}</div></section>` : ''}
      ${ask.length ? `<section class="sms-group"><h3>${icon('info', 'sm')}Needs you (${ask.length})</h3>${ask.some((x) => x.m.unverified) ? `<p class="small muted"><strong>Check your mobile money balance first.</strong> ${ask.every((x) => x.m.unverified) ? "These messages didn't" : "Some of these didn't"} come from MTN, Airtel or Zamtel directly, so they could be fake. Only record money you can see arrived.</p>` : ''}<p class="small muted">Choose who paid. A new number will be added to their lines for next time.</p>
        ${ask.map(({ m, guess }, i) => `<form class="card pad sms-ask" data-form="smsAssign"><input type="hidden" name="i" value="${i}">
          <div class="title" style="font-weight:700">${money(m.amount)}${m.name ? ` from ${esc(m.name)}` : ''}</div><div class="meta">${m.phone ? LH.prettyPhone(m.phone) : 'No number in the message'}${m.ref ? ` · Ref ${esc(m.ref)}` : ''}</div>
          <div class="btn-row mt-s"><select class="input" name="tenant" required style="flex:1.6"><option value="">Who paid?</option>${activeTenants().map((t) => `<option value="${esc(t.id)}" ${guess && guess.id === t.id ? 'selected' : ''}>${esc(t.name)} — ${esc(unitOf(t).label)}</option>`).join('')}</select><button class="btn primary" type="submit">Record</button></div>
          ${m.unverified ? `<div class="help">Not from MTN, Airtel or Zamtel directly.</div>` : guess ? `<div class="help">The name matches ${esc(guess.name)}. Check before recording.</div>` : ''}</form>`).join('')}</section>` : ''}
      ${dup.length ? `<p class="small muted mt">${dup.length} message${dup.length === 1 ? ' was' : 's were'} already recorded, so ${dup.length === 1 ? 'it was' : 'they were'} skipped.</p>` : ''}
      ${!found.length ? `<div class="empty">No money received was found in what you pasted. Paste the whole message from MTN MoMo or Airtel Money, including the amount.</div>` : ''}
      <div class="btn-row mt"><button class="btn" data-action="smsAgain">Paste more</button><button class="btn primary" data-action="closeSheet">Done</button></div>`);
    if (done.length) { render(); try { navigator.vibrate && navigator.vibrate(25); } catch (e) {} }
  }

  /* ---------- Android app: read MoMo / Airtel SMS automatically ----------
     Only in the Android app (native.js). The landlord switches it on once in More; from then on
     every "money received" SMS is matched to a tenant by their phone lines and recorded, whether
     it arrived while the app was open or closed. Only new messages after switching on are used. */
  const SMS_AUTO = 'landlordhub.smsauto', SMS_SINCE = 'landlordhub.smssince';
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
  // Real payment SMS come from a sender name such as "MoMo", "AirtelMoney" or "Zamtel", never a phone number.
  // Keep in step with TRUSTED_SENDER in android/.../SmsStore.java.
  const TRUSTED_SENDER = /momo|mtn|airtel|zamtel|kwacha/i;
  const trustedSender = (from) => /[a-z]/i.test(String(from || '')) && TRUSTED_SENDER.test(String(from || ''));
  let smsAccess = null; // is Notification access on? (checked each time the app is opened)
  const smsAutoOn = () => !!window.LHNative && lsGet(SMS_AUTO) === '1';
  let smsSyncing = false, smsAgainAfter = false, smsWantsOn = false;
  const smsQueue = []; // pop-ups that arrived while the app is open

  /* Payments read from MoMo / Airtel / Zamtel pop-ups are recorded quietly: no sheet, no prompt.
     Only an exact match between the sender's number and one of a tenant's saved lines is taken off
     that tenant's rent. Anything else waits in a short list on the More page for the landlord. */
  function recordQuietly(found) {
    let changed = false;
    found.forEach((m) => {
      if (alreadyRecorded(m)) return;
      // A number in the message must be one of a tenant's saved lines. With no number (money sent from
      // another network), the full name must match exactly one tenant.
      let t = null;
      if (!m.unverified) {
        if (m.phone) t = tenantByLine(m.phone);
        // The name the tenant's line is registered in (as MoMo / Airtel show it) counts first, then their saved name.
        else if (m.name) { const hits = activeTenants().filter((x) => (x.momoName && LH.sameName(x.momoName, m.name)) || LH.sameName(x.name, m.name)); t = hits.length === 1 ? hits[0] : null; }
      }
      const wallet = LH.wallet(m.net || LH.network(state.landlord.phone));
      if (t) {
        recordFromSms(t, m, 'Automatic (' + wallet + ')');
        state.activity.push({ id: LH.uid('a'), date: iso(T()), who: 'Landlord Hub', text: `Recorded ${money(m.amount)} from ${t.name} (${m.phone ? LH.prettyPhone(m.phone) : 'matched by name'}) from a ${wallet} message`, at: Date.now() });
      } else {
        state.smsWaiting = state.smsWaiting || [];
        if (state.smsWaiting.some((w) => smsKey(w) === smsKey(m))) return;
        state.smsWaiting.push(m);
      }
      changed = true;
    });
    if (changed) { save(); render(); }
  }
  const smsWaiting = () => (state.smsWaiting = (state.smsWaiting || []).filter((m) => !alreadyRecorded(m)));

  async function nativeSmsSync(live) {
    if (live) smsQueue.push(live);
    if (window.LHNative && session && session.role === 'tenant') return tenantSmsSync(); // the tenant's phone: money SENT
    if (!window.LHNative || !session || session.role !== 'landlord') return;
    if (smsSyncing) { smsAgainAfter = true; return; } // a second pop-up while the first is being recorded
    smsSyncing = true;
    try {
      const st = await window.LHNative.status().catch(() => ({ granted: false }));
      const was = smsAccess; smsAccess = !!st.granted;
      // Coming back from the phone's settings after tapping Turn on.
      if (smsWantsOn) {
        smsWantsOn = false;
        if (smsAccess) {
          lsSet(SMS_AUTO, '1'); lsSet(SMS_SINCE, String(Date.now())); // only payments from now on
          log('Turned on automatic recording of MoMo, Airtel and Zamtel payments');
          save(); render(); toast('On. Payments from your tenants will now be recorded by themselves.');
        } else toast('Notification access is still off, so payments are not recorded yet.');
      } else if (was !== smsAccess && route()[0] === 'more') render();
      if (!smsAutoOn() || !smsAccess) return;
      const since = Number(lsGet(SMS_SINCE)) || 0;
      const msgs = smsQueue.splice(0).concat(await window.LHNative.pending().catch(() => []));
      const found = [];
      msgs.forEach((x) => {
        if (x.date && x.date < since) return; // from before it was switched on
        const unverified = !trustedSender(x.from);
        // From the network itself: it must pass that network's checklist (LH.readPaymentPopup in core.js).
        (unverified ? LH.parseMoneySms(x.body) : LH.readPaymentPopup(x.from, x.body)).forEach((m) => {
          if (!m.date && x.date) m.date = iso(new Date(Number(x.date)));
          if (unverified) m.unverified = true;
          // Two messages can tell of one payment (MTN, from Airtel): keep the one that names the sender.
          const i = found.findIndex((f) => smsKey(f) === smsKey(m));
          if (i < 0) found.push(m); else if (!found[i].phone && !found[i].name && (m.phone || m.name)) found[i] = m;
        });
      });
      // Pop-ups from MoMo / Airtel / Zamtel are recorded quietly. A message the landlord shared into
      // the app themselves (Share → Landlord Hub) is shown, so they can check it before recording.
      const shared = found.filter((m) => m.unverified && !alreadyRecorded(m));
      recordQuietly(found.filter((m) => !m.unverified));
      if (shared.length) smsResults(shared, true);
    } finally {
      smsSyncing = false;
      if (smsAgainAfter) { smsAgainAfter = false; nativeSmsSync(); }
    }
  }
  if (window.LHNative) {
    window.LHNative.onMessage((m) => nativeSmsSync(m));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { nativeSmsSync(); scheduleRentNotes(); } });
  }
  /* ---------- The tenant's phone: rent paid by MoMo / Airtel / Zamtel ----------
     A tenant turns this on once (Account). When their own pop-up says money was SENT to the landlord's
     name ("You have sent Money to HAGGAI MUKONKA …"), the payment is recorded for them with the amount
     and transaction ID, and goes to the landlord, who confirms it with one tap (then it comes off the
     rent). The name is the first check: the landlord's name, or a name the landlord saved as the one
     their line is registered in. Nothing is read from messages about anything else. */
  const TEN_AUTO = 'landlordhub.tenantauto', TEN_SINCE = 'landlordhub.tenantsince';
  const tenantAutoOn = () => !!window.LHNative && lsGet(TEN_AUTO) === '1';
  const landlordNames = () => [state.landlord && state.landlord.name, ...((state.landlord && state.landlord.momoNames) || [])].filter(Boolean);
  async function tenantSmsSync() {
    if (smsSyncing) { smsAgainAfter = true; return; }
    smsSyncing = true;
    try {
      const st = await window.LHNative.status().catch(() => ({ granted: false }));
      smsAccess = !!st.granted;
      if (smsWantsOn) {
        smsWantsOn = false;
        if (smsAccess) { lsSet(TEN_AUTO, '1'); lsSet(TEN_SINCE, String(Date.now())); render(); toast(`On. Rent you send to ${first(state.landlord.name)} by MoMo or Airtel is recorded by itself.`); }
        else toast('Notification access is still off, so payments are not recorded yet.');
      }
      if (!tenantAutoOn() || !smsAccess) return;
      const t = myTenant(); if (!t) return;
      const since = Number(lsGet(TEN_SINCE)) || 0, names = landlordNames();
      const msgs = smsQueue.splice(0).concat(await window.LHNative.pending().catch(() => []));
      const added = [];
      msgs.forEach((x) => {
        if (x.date && x.date < since) return; // from before it was turned on
        const m = LH.readSentPopup(x.from, x.body);
        if (!m || !LH.paidToLandlord(m, names)) return; // first check: sent to the landlord's name
        const same = (p) => p.tenantId === t.id && p.status !== 'rejected' && m.ref && p.ref && p.ref.toUpperCase() === m.ref.toUpperCase();
        if (state.payments.some(same) || added.some(same)) return; // already recorded
        const day = m.date && m.date <= iso(T()) ? m.date : iso(new Date(Number(x.date) || Date.now()));
        const p = { id: LH.uid('p'), tenantId: t.id, amount: m.amount, date: day, method: LH.wallet(m.net), ref: (m.ref || '').slice(0, 60), by: 'tenant', byName: t.name, status: 'pending', proof: '',
          note: `Read from ${first(t.name)}'s ${LH.wallet(m.net)} message: sent to ${m.toName}${m.toPhone ? ' on ' + LH.prettyPhone(m.toPhone) : ''}`.slice(0, 300), at: Date.now() };
        if (t.tenancyId) p.tenancyId = t.tenancyId;
        added.push(p);
      });
      if (!added.length) return;
      state.payments.push(...added);
      log(`${t.name} paid ${money(sum(added, (p) => p.amount))} by mobile money (read from their message)`);
      save(); render();
      toast(`${money(sum(added, (p) => p.amount))} to ${first(state.landlord.name)} recorded. It comes off your rent when ${first(state.landlord.name)} confirms it.`);
    } finally {
      smsSyncing = false;
      if (smsAgainAfter) { smsAgainAfter = false; tenantSmsSync(); }
    }
  }
  function tenantSmsCard() {
    if (!window.LHNative) return '';
    const on = tenantAutoOn() && smsAccess !== false, lost = tenantAutoOn() && smsAccess === false, lf = esc(first(state.landlord.name));
    return `<section class="section"><div class="section-head"><h2>Rent paid by MoMo or Airtel</h2></div>
      <div class="card pad link-card ${on ? 'ok' : ''}"><span class="at-icon">${icon(on ? 'check' : 'sms')}</span><div class="grow">
        <strong>${on ? 'On: your payments are recorded by themselves' : lost ? 'Off: notification access was turned off' : 'Record my rent payments by themselves'}</strong>
        <div class="small muted">${on ? `When your MTN MoMo, Airtel Money or Zamtel message says you sent money to ${lf}, the payment is recorded and sent to ${lf} to confirm.` : `Landlord Hub only looks at the pop-ups from MTN MoMo, Airtel Money and Zamtel. When one says you sent money to ${lf}, the payment is recorded for you, with its transaction ID. Nothing else is read.`}</div>
        ${on ? '<button class="btn sm mt-s" data-action="tenantAutoOff">Turn off</button>' : '<button class="btn primary sm mt-s" data-action="smsAutoEnable">Turn on</button>'}
      </div></div></section>`;
  }
  function smsAutoCard() {
    const head = '<section class="section"><div class="section-head"><h2>Automatic MoMo, Airtel and Zamtel payments</h2></div>';
    if (!window.LHNative) {
      return `<section class="section"><div class="section-head"><h2>MoMo, Airtel and Zamtel payments</h2></div>
        <div class="card pad link-card"><span class="at-icon">${icon('sms')}</span><div class="grow"><strong>In the Android app</strong><div class="small muted">Landlord Hub finds the exact MTN MoMo, Airtel Money or Zamtel message for each payment, so you can check the amount, sender and transaction ID before you confirm it. Here in the browser, paste the message with “Record from a payment SMS”.</div></div></div></section>`;
    }
    const on = smsAutoOn() && smsAccess !== false, lost = smsAutoOn() && smsAccess === false;
    const waiting = smsWaiting();
    return `${head}
      <div class="card pad link-card ${on ? 'ok' : ''}"><span class="at-icon">${icon(on ? 'check' : 'sms')}</span><div class="grow">
        <strong>${on ? 'On: payments are recorded by themselves' : lost ? 'Off: notification access was turned off' : 'Record payments automatically'}</strong>
        <div class="small muted">${on
          ? "When a MoMo, Airtel or Zamtel pop-up says money came in from a number saved for a tenant (or, when there's no number, from a name that matches exactly one tenant), it is taken off what that tenant owes. Nothing pops up; you see it on the tenant's page."
          : "This looks only at the pop-ups from MTN MoMo, Airtel Money and Zamtel. When the number that sent money is one of a tenant's saved lines, or the name matches exactly one tenant when there's no number, the payment is taken off their rent by itself."}</div>
        ${on ? '' : '<div class="small muted mt-s">Tap Turn on, switch on <strong>Landlord Hub</strong> under <strong>Notification access</strong>, then come back.</div>'}
        <button class="btn ${on ? '' : 'primary'} sm mt-s" data-action="${on ? 'smsAutoOff' : 'smsAutoEnable'}">${on ? 'Turn off' : 'Turn on'}</button>
      </div></div>
      ${waiting.length ? `<div class="card pad mt-s"><strong>${waiting.length} payment${waiting.length === 1 ? '' : 's'} not matched to a tenant</strong><div class="small muted">${money(waiting.reduce((x, m) => x + m.amount, 0))} in total. ${waiting.length === 1 ? 'It was' : 'These were'} not taken off anyone's rent.</div>
        <div class="btn-row mt-s"><button class="btn primary sm" data-action="smsReviewWaiting">Choose who paid</button><button class="btn sm" data-action="smsClearWaiting">Clear</button></div></div>` : ''}
    </section>`;
  }

  // One-tap amounts, so most payments need no typing at all.
  function quickAmounts(t, current) {
    if (!t) return '';
    const a = acct(t), per = perWord(t), opts = [];
    if (a.balance > 0) opts.push([a.balance, `All owed ${money(a.balance)}`]);
    if (a.per !== a.balance) opts.push([a.per, `${/^\d/.test(per) ? '' : '1 '}${per} ${money(a.per)}`]);
    if (a.balance > 0 && a.balance > a.per) opts.push([Math.round(a.balance / 2), `Half ${money(Math.round(a.balance / 2))}`]);
    if (per === 'month') opts.push([a.per * 3 + Math.max(0, a.balance), `${a.balance > 0 ? 'Owed + ' : ''}3 months ${money(a.per * 3 + Math.max(0, a.balance))}`]);
    return opts.map(([v, l]) => `<button type="button" class="chip${Number(current) === v ? ' active' : ''}" data-action="quickAmount" data-v="${v}">${l}</button>`).join('');
  }
  /* The rent still owed as a sum that always adds up: what was charged, less what has been paid towards it. */
  function rentSum(a) {
    const open = a.periods.filter((p) => p.state !== 'paid' && p.amount > 0);
    if (a.balance <= 0 || !open.length) return '';
    const total = sum(open, (p) => p.amount), rows = open.length > 4
      ? `<dt>Rent for ${open.length} periods</dt><dd>${money(total)}</dd>`
      : open.map((p) => `<dt>Rent, ${esc(p.label)}</dt><dd>${money(p.amount)}</dd>`).join('');
    return `<dl class="kv">${rows}<dt>Paid</dt><dd>−${money(sum(open, (p) => p.paidAmt || 0))}</dd><dt class="total">Left to pay</dt><dd class="total">${money(a.balance)}</dd></dl>`;
  }
  const afterPaying = (a) => (a.balance > 0 ? `${money(a.balance)} left to pay` : a.balance < 0 ? `Rent fully paid, ${money(-a.balance)} paid ahead` : 'Rent fully paid');
  function payHelp(t, amount) {
    if (!t) return 'Choose a tenant to see their balance.';
    const a = acct(t), v = Number(amount) || 0;
    if (!v) return `Owes ${money(Math.max(0, a.balance))}.`;
    const after = a.balance - v;
    if (after > 0) return `${money(after)} will still be owed after this payment.`;
    if (after === 0) return 'This clears the balance.';
    const periods = a.per > 0 ? Math.floor(-after / a.per + 0.0001) : 0;
    const unitsAhead = a.unit.period === 'term' ? periods : periods * LH.every(t, a.unit), word = a.unit.period === 'term' ? 'term' : 'month';
    return `Clears the balance and leaves ${money(-after)} as advance rent${periods ? ` (${unitsAhead} ${word}${unitsAhead === 1 ? '' : 's'})` : ''}.`;
  }

  /* ---------- Receipt numbers ----------
     Not syncing: one running number on this device, as before. Syncing online: numbers come from
     blocks this device reserved (see LHSync.reserveReceipts), so two of the landlord's devices
     working offline at the same time can never give out the same number. */
  const receiptNo = (r) => { const m = /^LH-\d{4}-(\d+)$/.exec(r || ''); return m ? Number(m[1]) : 0; };
  const usedReceiptMax = () => Math.max(state.receiptSeq || 0, 0, ...state.payments.map((x) => receiptNo(x.receipt)));
  const blockKey = () => 'landlordhub.receipts.' + (session && session.uid);
  const receiptPool = () => { try { const v = JSON.parse(localStorage.getItem(blockKey())); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const setReceiptPool = (v) => { try { localStorage.setItem(blockKey(), JSON.stringify(v)); } catch (e) {} };
  const landlordSyncing = () => syncOn() && session.role === 'landlord' && !session.member && window.LHSync && window.LHSync.reserveReceipts;
  let toppingUp = false;
  // Keep at least 5 numbers in hand while online.
  function topUpReceipts() {
    if (!landlordSyncing() || toppingUp || navigator.onLine === false) return;
    if (receiptPool().length >= 5) return;
    toppingUp = true;
    window.LHSync.reserveReceipts(20, usedReceiptMax() + 1)
      .then((r) => {
        const pool = receiptPool(), used = usedReceiptMax();
        for (let n = r.from; n <= r.to; n++) if (n > 0 && !pool.includes(n)) pool.push(n);
        // Never hand out a number already printed on a receipt here.
        setReceiptPool(pool.filter((n) => !state.payments.some((x) => receiptNo(x.receipt) === n)).sort((a, b) => a - b));
        if (used > (state.receiptSeq || 0)) state.receiptSeq = used;
      })
      .catch((e) => console.warn('Landlord Hub receipts:', e))
      .finally(() => { toppingUp = false; });
  }
  // A short tag for this device, used only if it runs out of reserved numbers while offline.
  function deviceTag() {
    let t = ''; try { t = localStorage.getItem('landlordhub.deviceTag') || ''; } catch (e) {}
    if (!/^[A-Z0-9]{3}$/.test(t)) {
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; t = '';
      for (let i = 0; i < 3; i++) t += A[Math.floor(Math.random() * A.length)];
      try { localStorage.setItem('landlordhub.deviceTag', t); } catch (e) {}
    }
    return t;
  }
  function nextReceipt(date) {
    const year = String(date || iso(T())).slice(0, 4);
    if (landlordSyncing()) {
      const pool = receiptPool();
      const n = pool.shift();
      if (n) {
        setReceiptPool(pool);
        state.receiptSeq = Math.max(state.receiptSeq || 0, n);
        topUpReceipts();
        return `LH-${year}-${String(n).padStart(4, '0')}`;
      }
      // Out of reserved numbers and offline: a number no other device can produce.
      state.receiptSeq = (state.receiptSeq || 0) + 1;
      topUpReceipts();
      return `LH-${year}-${String(state.receiptSeq).padStart(4, '0')}-${deviceTag()}`;
    }
    state.receiptSeq = (state.receiptSeq || 0) + 1;
    return `LH-${year}-${String(state.receiptSeq).padStart(4, '0')}`;
  }

  function addPayment(p) {
    if (session && session.member && session.role === 'caretaker') {
      // A caretaker's receipts have their own series (e.g. LH-2026-C1-0007), so they never clash
      // with the landlord's numbers.
      let n = 0; try { n = Number(localStorage.getItem('landlordhub.careSeq.' + session.id)) || 0; } catch (e) {}
      const tag0 = (initials(me().name) + String(session.id).slice(-2)).toUpperCase().replace(/[^A-Z0-9]/g, '');
      n = Math.max(n, ...state.payments.filter((x) => x.by === 'caretaker' && String(x.receipt || '').includes(`-${tag0}-`)).map((x) => Number(String(x.receipt).split('-').pop()) || 0)) + 1;
      try { localStorage.setItem('landlordhub.careSeq.' + session.id, String(n)); } catch (e) {}
      // Short and readable: the caretaker's initials plus two letters of their id, e.g. LH-2026-EMQH-0001.
      const tag = (initials(me().name) + String(session.id).slice(-2)).toUpperCase().replace(/[^A-Z0-9]/g, '');
      p.receipt = `LH-${p.date.slice(0, 4)}-${tag}-${String(n).padStart(4, '0')}`;
    } else {
      p.receipt = nextReceipt(p.date);
    }
    p.id = p.id || LH.uid('p');
    p.at = Date.now();
    const who = byId(state.tenants, p.tenantId);
    if (who && who.tenancyId && !p.tenancyId) p.tenancyId = who.tenancyId;
    state.payments.push(p);
    save();
    return p;
  }

  /* ---------- Money into "Received" ----------
     When the landlord receives a payment, a clear "K2,000 received" card shows in the middle,
     then glides into the Received card, which glows while its figure counts up. */
  let moneyIn = null;
  function moneyToReceived({ amount, from, to }) {
    const card = document.querySelector('.stat.hero[data-short="Received"]');
    if (!card) return;
    const val = card.querySelector('.value'), cval = card.querySelector('.c-value');
    const end = card.getBoundingClientRect();
    if (end.bottom < 0 || end.top > innerHeight) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Show the old total until the money arrives, so the rise is visible.
    if (from != null && to != null) { val.textContent = money(from); if (cval) cval.textContent = money(from); }
    // The card's figure rises steadily from the old total to the new one.
    const countUp = () => {
      if (to == null || from == null || from === to) return;
      const t0 = performance.now(), dur = reduce ? 0 : 1100;
      const step = (now) => {
        const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
        const v = money(Math.round(from + (to - from) * e));
        val.textContent = v; if (cval) cval.textContent = v;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    // On arrival: a soft glow around the card and a "+K2,000" label that rises above it, then fades.
    const arrive = () => {
      card.animate([
        { boxShadow: '0 0 0 0 rgba(29,114,69,0)' },
        { boxShadow: '0 0 0 5px rgba(29,114,69,.45), 0 16px 30px -14px rgba(126,2,35,.6)', offset: 0.25 },
        { boxShadow: '0 0 0 0 rgba(29,114,69,0)' },
      ], { duration: 1400, easing: 'ease-out' });
      const r = card.getBoundingClientRect();
      const tag = document.createElement('div');
      tag.className = 'money-tag'; tag.setAttribute('aria-hidden', 'true');
      tag.textContent = `+${money(amount)}`;
      document.body.appendChild(tag);
      const tx = r.left + r.width / 2 - tag.offsetWidth / 2, ty = r.bottom + 6;
      tag.animate([
        { transform: `translate(${tx}px, ${ty + 10}px)`, opacity: 0 },
        { transform: `translate(${tx}px, ${ty}px)`, opacity: 1, offset: 0.15 },
        { transform: `translate(${tx}px, ${ty}px)`, opacity: 1, offset: 0.75 },
        { transform: `translate(${tx}px, ${ty - 6}px)`, opacity: 0 },
      ], { duration: 2200, easing: 'ease-out', fill: 'both' }).onfinish = () => tag.remove();
      countUp();
    };
    if (reduce) return arrive();
    // 1. A clear card appears in the middle: "K2,000 received" — held long enough to read.
    // 2. It glides smoothly up to the Received card, getting smaller, and settles into it.
    const note = document.createElement('div');
    note.className = 'money-fly'; note.setAttribute('aria-hidden', 'true');
    note.innerHTML = `<span class="mf-tick">${icon('check', 'sm')}</span><span><span class="mf-amt num">${money(amount)}</span><span class="mf-sub">received</span></span>`;
    document.body.appendChild(note);
    const w = note.offsetWidth, h = note.offsetHeight;
    const sx = innerWidth / 2, sy = innerHeight * 0.55;
    const ex = end.left + end.width / 2, ey = end.top + end.height / 2;
    const at = (x, y, s) => `translate(${x - w / 2}px, ${y - h / 2}px) scale(${s})`;
    note.animate([
      { transform: at(sx, sy + 16, 0.92), opacity: 0 },
      { transform: at(sx, sy, 1), opacity: 1, offset: 0.16 },
      { transform: at(sx, sy, 1), opacity: 1, offset: 0.46 },                       // hold to read
      { transform: at((sx + ex) / 2, (sy + ey) / 2 - 24, 0.7), opacity: 1, offset: 0.74 }, // gentle curve
      { transform: at(ex, ey, 0.32), opacity: 0 },
    ], { duration: 2000, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' }).onfinish = () => { note.remove(); arrive(); };
  }

  function paidSheet(p, msg) {
    const t = byId(state.tenants, p.tenantId);
    // Landlord only: queue the "money into Received" animation for when this sheet closes.
    if (session.role === 'landlord') {
      const now = T(), d = parse(p.date), thisMonth = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      const to = monthStats(now.getFullYear(), now.getMonth()).received;
      moneyIn = { amount: p.amount, from: thisMonth ? to - p.amount : null, to: thisMonth ? to : null };
    }
    try { navigator.vibrate && navigator.vibrate(25); } catch (e) {}
    setSheet(`<div class="done">
      <div class="done-mark"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
      <h2>${money(p.amount)}</h2>
      <div style="font-weight:650;margin-top:6px">Paid</div>
      <div class="what">${esc(msg || `${t.name} · ${p.method}`)}</div>
      <div class="num" style="font-weight:650;margin-top:10px">${afterPaying(acct(t))}</div>
      <div class="small faint mt-s">Receipt ${esc(p.receipt)}</div>
      <div class="btn-row mt" style="margin-top:22px"><button class="btn" data-action="receipt" data-id="${esc(p.id)}">${icon('receipt', 'sm')}View receipt</button><button class="btn primary" data-action="closeSheet">Done</button></div>
    </div>`);
    render();
  }

  // "K2,350.50" → "Two thousand three hundred and fifty kwacha and fifty ngwee only"
  function amountInWords(n) {
    const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    const under1000 = (x) => {
      const h = Math.floor(x / 100), r = x % 100;
      const rest = r < 20 ? ones[r] : tens[Math.floor(r / 10)] + (r % 10 ? '-' + ones[r % 10] : '');
      return [h ? ones[h] + ' hundred' : '', rest].filter(Boolean).join(h && rest ? ' and ' : '');
    };
    const words = (x) => {
      if (x === 0) return 'zero';
      const parts = [];
      [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [1, '']].forEach(([v, name]) => {
        const c = Math.floor(x / v) % 1000;
        if (c) parts.push(under1000(c) + (name ? ' ' + name : ''));
      });
      const last = x % 1000;
      if (parts.length > 1 && last > 0 && last < 100) parts[parts.length - 1] = 'and ' + parts[parts.length - 1];
      return parts.join(' ');
    };
    const k = Math.floor(n), ng = Math.round((n - k) * 100);
    const s = `${words(k)} kwacha${ng ? ' and ' + words(ng) + ' ngwee' : ''} only`;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // Receipt watermark: the Landlord Hub logo, with its white house and lettering turned into a faint
  // wine tint on transparent paper (the logo's own red background drops away). Made once, then reused.
  let watermarkDone = false;
  function ensureWatermark() {
    if (watermarkDone) return; watermarkDone = true;
    const img = new Image();
    img.onload = () => {
      try {
        const w = 600, h = Math.round((img.naturalHeight / img.naturalWidth) * w);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h), px = d.data;
        for (let i = 0; i < px.length; i += 4) {
          const lum = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
          const a = Math.max(0, Math.min(1, (lum - 0.25) / 0.6)); // background ≈ 0, white strokes ≈ 1
          px[i] = 126; px[i + 1] = 2; px[i + 2] = 35; px[i + 3] = Math.round(a * 255);
        }
        g.putImageData(d, 0, 0);
        document.documentElement.style.setProperty('--wm', `url(${c.toDataURL('image/png')})`);
      } catch (e) { /* no watermark if the browser blocks canvas reads */ }
    };
    img.src = 'icons/logo.webp';
  }

  function receiptSheet(id) {
    const p = byId(state.payments, id); if (!p) return;
    if (p.kind === 'correction') return correctionSheet(p);
    const t = byId(state.tenants, p.tenantId); if (!t) return toast('This tenant is no longer in your records');
    const fixed = LH.correctionOf(state, p.id);
    const u = placeOfPayment(p), a = acct(t);
    const text = `OFFICIAL RECEIPT ${p.receipt}\n\nReceived from: ${t.name}\nAmount: ${money(p.amount)}\nFor: Rent – ${u.label}, ${propOf(u).name}\nDate paid: ${LH.fmtFormal(parse(p.date))}\nPayment method: ${p.method}${p.ref ? ' (Ref: ' + p.ref + ')' : ''}\nBalance outstanding: ${money(Math.max(0, a.balance))}\n\n${signoffFor(t)}\nIssued via Landlord Hub`;
    const L0 = state.landlord, prop = propOf(u);
    ensureWatermark();
    // A one-page, standard receipt: issuer, receipt number and date, payer, amount in figures and words,
    // payment details, balance, a PAID stamp and a signature line, over a faint Landlord Hub watermark.
    openSheet(`${sheetHead('Receipt')}
      ${fixed ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>This receipt was corrected${fixed.at ? ` on ${LH.stampTime(fixed.at)}` : ''}: ${esc(fixed.reason || '')}. <button class="link-btn" data-action="receipt" data-id="${esc(fixed.id)}">See the correction</button></span></div>` : ''}
      <article class="receipt doc" aria-label="Receipt ${esc(p.receipt || '')}">
        <div class="r-watermark" aria-hidden="true"></div>
        <header class="r-head">
          <div class="logo r-logo" role="img" aria-label="Landlord Hub"></div>
          <div class="r-title"><div class="r-kicker">Official receipt</div><div class="r-no num">${esc(p.receipt || '—')}</div><div class="r-date">${fmtDate(parse(p.date))}</div></div>
        </header>
        <div class="r-parties">
          <div><div class="r-cap">Issued by</div><div class="r-strong">${esc(L0.business || L0.name)}</div><div>${esc(L0.name)}</div><div class="num">${LH.prettyPhone(L0.phone)}</div></div>
          <div><div class="r-cap">Received from</div><div class="r-strong">${esc(t.name)}</div><div>${esc(u.label)}, ${esc(prop.name)}</div>${prop.area ? `<div>${esc(prop.area)}</div>` : ''}<div class="num">${LH.prettyPhone(t.phone)}</div></div>
        </div>
        <div class="r-amount-box">
          <div class="r-cap">Amount received</div>
          <div class="r-amount num">${money(p.amount)}</div>
          <div class="r-words">${esc(amountInWords(p.amount))}</div>
          <div class="r-stamp${fixed ? ' off' : ''}">${fixed ? 'Corrected' : 'Paid'}</div>
        </div>
        <table class="r-table">
          <tr><th scope="row">Payment for</th><td>Rent · ${esc(u.label)}</td></tr>
          <tr><th scope="row">Date paid</th><td>${fmtDate(parse(p.date))}</td></tr>
          <tr><th scope="row">Paid by</th><td>${esc(p.method)}</td></tr>
          ${p.ref ? `<tr><th scope="row">Transaction ref.</th><td class="num">${esc(p.ref)}</td></tr>` : ''}
          <tr><th scope="row">Recorded by</th><td>${esc(p.by === 'tenant' ? 'Tenant, paid in the app' : p.byName)}</td></tr>
          <tr class="r-total"><th scope="row">Account balance today</th><td class="num">${a.balance < 0 ? money(-a.balance) + ' in credit' : a.balance === 0 ? 'Nothing owed' : money(a.balance) + ' owed'}</td></tr>
        </table>
        <footer class="r-foot">
          <div class="r-sign"><div class="r-sign-line">${esc(L0.name)}</div><div class="r-cap">Landlord</div></div>
          <p>Thank you for your payment. Keep this receipt as proof of payment.<br>Made with Landlord Hub · Receipt ${esc(p.receipt || '')}${p.seal ? `<br>Fingerprint <span class="num">${LH.shortPrint(p.seal)}</span>` : ''}</p>
        </footer>
      </article>
      <div class="btn-row mt"><a class="btn" href="${LH.waLink(session.role === 'tenant' ? state.landlord.phone : t.phone, text)}" target="_blank" rel="noopener">${icon('chat', 'sm')}Share</a><button class="btn" data-action="print">${icon('download', 'sm')}Save PDF</button></div>
      ${sealLine('payment', p)}
      ${session.role === 'landlord' && p.status === 'confirmed' && !fixed ? `<button class="btn ghost block mt-s" data-action="fixPayment" data-id="${esc(p.id)}">${icon('edit', 'sm')}Fix a mistake</button>` : ''}`);
  }

  /* Checking a receipt someone shows you: type its number (or the fingerprint at its foot). If it is one of
     these records, its fingerprint is shown next, the one on the paper can be compared with it, and the
     receipt opens. Finding the number is not enough on its own: the amount and date must match too. */
  function checkReceiptSheet() {
    ui.rq = ''; ui.rp = '';
    openSheet(`${sheetHead('Check a receipt')}
      <p class="small muted" style="margin:0 0 12px">See if a receipt someone shows you is really one of yours, and unchanged.</p>
      <label class="field" style="margin-bottom:0"><span class="label">Receipt number</span>
        <input id="rq" class="input num" type="search" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="LH-2026-0042" data-input="receiptQuery"></label>
      <div class="help">It's at the top of the receipt. You can also type the fingerprint from the bottom.</div>
      <div id="rq-result" aria-live="polite"></div>`);
    setTimeout(() => { const el = document.getElementById('rq'); if (el) el.focus(); }, 50);
  }
  function receiptCheckHTML(q) {
    if (!String(q || '').trim()) return '';
    const f = LH.findReceipt(state, q);
    if (!f) {
      const byPrint = LH.looksLikePrint(q);
      return `<div class="banner warn mt">${icon('info', 'sm')}<span>${byPrint ? 'No receipt with this fingerprint' : 'No receipt with this number'} on this phone. Check what you typed. If it was made on another phone, open the app there or let it sync first.</span></div>`;
    }
    const p = f.payment, t = byId(state.tenants, p.tenantId), fixed = LH.correctionOf(state, p.id);
    return `<div class="card pad mt rc-found">
        <div class="rc-line">${icon('check', 'sm')}<span>Receipt <strong class="num">${esc(p.receipt)}</strong> is in your records</span></div>
        <div class="rc-print"><span class="r-cap">Its fingerprint</span><span class="num">${p.seal ? LH.shortPrint(p.seal) : 'Not sealed yet'}</span></div>
        ${f.by === 'number' && p.seal ? `<label class="field mt-s" style="margin-bottom:0"><span class="label">Fingerprint on the receipt you're holding <span class="faint">(optional)</span></span>
          <input class="input num" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="16 letters and numbers" value="${esc(ui.rp || '')}" data-input="receiptPrint"></label>
          <div id="rp-result">${printCheckHTML(p, ui.rp)}</div>`
        : f.by === 'fingerprint' ? `<div class="seal">${icon('shield', 'sm')}<span>The fingerprint you typed belongs to this receipt</span></div>` : ''}
        <table class="r-table mt-s">
          <tr><th scope="row">Amount</th><td class="num">${money(p.amount)}</td></tr>
          <tr><th scope="row">Date paid</th><td>${fmtDate(parse(p.date))}</td></tr>
          <tr><th scope="row">From</th><td>${esc(t ? t.name : 'A former tenant')}</td></tr>
          <tr><th scope="row">Paid by</th><td>${esc(p.method || '')}</td></tr>
        </table>
        <p class="small muted" style="margin:8px 0 0">Check that the amount and date match the receipt you're holding. If they don't, it was changed.</p>
        ${fixed ? `<div class="banner warn mt-s">${icon('info', 'sm')}<span>This receipt was later corrected: ${esc(fixed.reason || '')}</span></div>` : ''}
        ${sealLine('payment', p)}
      </div>
      <button class="btn primary block mt" data-action="receipt" data-id="${esc(p.id)}">${icon('receipt', 'sm')}View the receipt</button>`;
  }
  function printCheckHTML(p, s) {
    if (!String(s || '').trim()) return '';
    if (!LH.looksLikePrint(s)) return '<div class="help">Type all 16 letters and numbers.</div>';
    if (LH.printMatches(p, s)) return `<div class="seal">${icon('shield', 'sm')}<span>It matches. This is the receipt that was issued.</span></div>`;
    const other = LH.findReceipt(state, s);
    return `<div class="seal bad">${icon('info', 'sm')}<span>It doesn't match receipt ${esc(p.receipt)}${other && other.by === 'fingerprint' ? ` (it belongs to ${esc(other.payment.receipt)})` : ''}. The receipt you're holding may have been changed. Don't rely on it.</span></div>`;
  }

  /* Send reminders, step 1: who gets one. Quick buttons tick everyone late, everyone who owes or all
     tenants; any name can then be ticked or unticked. Step 2 is remindSheet, one message each. */
  function remindGroups() {
    const late = lateList().map((s) => s.t), owing = owingTenants();
    const rest = activeTenants().filter((t) => !owing.includes(t)).sort((a, b) => a.name.localeCompare(b.name));
    // Late first (longest late at the top), then the others who owe, then everyone paid up.
    const list = [...late, ...owing.filter((t) => !late.includes(t)), ...rest];
    return { list, late, owing, all: activeTenants() };
  }
  function remindPickSheet() {
    const g = remindGroups();
    if (!g.list.length) return toast('Add a tenant first');
    const start = new Set((g.late.length ? g.late : g.owing).map((t) => t.id));
    const sub = (t) => {
      const a = acct(t), out = a.overdue > 0 ? `<span style="color:var(--overdue)">${money(a.overdue)} late · ${a.daysLate} day${a.daysLate === 1 ? '' : 's'}</span>`
        : a.balance > 0 ? `Owes ${money(a.balance)} · due ${fmtDay(a.dueDate)}` : `Paid up · next ${money(a.nextAmount)} on ${fmtDay(a.dueDate)}`;
      return `${out}${t.ended ? ' · Moved out' : ''}`;
    };
    const quick = [
      g.late.length && ['late', `Everyone late (${g.late.length})`],
      g.owing.length && g.owing.length !== g.late.length && ['owing', `Everyone who owes (${g.owing.length})`],
      ['all', `All tenants (${g.all.length})`],
      ['none', 'Untick all'],
    ].filter(Boolean);
    openSheet(`${sheetHead('Send reminders')}
      <form data-form="remindPicked" autocomplete="off">
        <p class="small muted" style="margin:-4px 0 12px">Tick who should get a reminder. Each message is written with that tenant's own amount and due date.</p>
        <div class="chips remind-quick" role="group" aria-label="Quick choices">${quick.map(([k, l]) => `<button type="button" class="chip" data-action="remindQuick" data-set="${k}">${l}</button>`).join('')}</div>
        <div class="pick-list mt-s">${g.list.map((t) => `<label class="pick-row"><input type="checkbox" name="to" value="${esc(t.id)}" data-input="remindTick" ${start.has(t.id) ? 'checked' : ''}><span class="pick-box" aria-hidden="true">${icon('check', 'sm')}</span><span class="grow"><span class="pick-name">${esc(t.name)}</span><span class="pick-sub">${sub(t)}</span></span></label>`).join('')}</div>
        <div class="pick-count" id="remind-count" aria-live="polite"></div>
        <button class="btn primary block lg mt" id="remind-go" type="submit">${icon('send')}Write the reminders</button>
      </form>`);
    syncRemindPicks(document.querySelector('[data-form=remindPicked]'));
  }
  function syncRemindPicks(form) {
    if (!form) return;
    const on = [...form.querySelectorAll('input[name=to]:checked')].map((b) => b.value), g = remindGroups();
    const same = (ts) => ts.length === on.length && ts.every((t) => on.includes(t.id));
    form.querySelectorAll('[data-action=remindQuick]').forEach((c) => {
      const k = c.dataset.set, hit = k === 'none' ? false : same(k === 'late' ? g.late : k === 'owing' ? g.owing : g.all);
      c.classList.toggle('active', hit); c.setAttribute('aria-pressed', hit);
    });
    form.querySelector('#remind-count').textContent = on.length ? `${on.length} tenant${on.length === 1 ? '' : 's'} will get a reminder` : 'Nobody ticked yet';
    form.querySelector('#remind-go').disabled = !on.length;
  }

  function remindSheet(ids, o = {}) {
    const list = ids.map((id) => byId(state.tenants, id)).filter(Boolean); if (!list.length) return;
    const one = list.length === 1;
    const back = o.back ? `<button class="btn ghost block mt-s" type="button" data-action="remindPick">${icon('back', 'sm')}Change who gets a reminder</button>` : '';
    openSheet(`${sheetHead(one ? `Remind ${first(list[0].name)}` : `Remind ${list.length} tenants`)}
      ${one ? `<div class="prose small card pad" style="background:var(--surface-2)">${linkText(reminderFor(list[0]))}</div>
        <div class="small faint mt-s">${LH.prettyPhone(list[0].phone)}</div>
        <div class="btn-row mt"><a class="btn primary" href="${LH.waLink(list[0].phone, reminderFor(list[0]))}" target="_blank" rel="noopener" data-after="reminded" data-id="${list[0].id}">${icon('chat', 'sm')}WhatsApp</a><a class="btn" href="${LH.smsLink(list[0].phone, reminderFor(list[0]))}" data-after="reminded" data-id="${list[0].id}">${icon('sms', 'sm')}SMS</a></div>`
      : `<div class="small muted" style="margin-bottom:12px">Each message is already written with the tenant's own amount.</div>
        <div class="list">${list.map((t) => { const a = acct(t); const sent = state.remindedAt[t.id] === iso(T()); return `<div class="row-wrap"><div class="row static"><span class="avatar">${initials(t.name)}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${a.balance > 0 ? `${money(a.balance)} owed` : `${money(a.nextAmount)} due ${fmtDay(a.dueDate)}`}${sent ? ' · <span style="color:var(--paid)">Sent today</span>' : ''}</div></div></div><div class="remind-btns"><a class="btn sm" href="${LH.smsLink(t.phone, reminderFor(t))}" data-after="reminded" data-id="${esc(t.id)}" aria-label="SMS ${esc(t.name)}">SMS</a><a class="btn sm${sent ? '' : ' primary'}" href="${LH.waLink(t.phone, reminderFor(t))}" target="_blank" rel="noopener" data-after="reminded" data-id="${esc(t.id)}" aria-label="WhatsApp ${esc(t.name)}">WhatsApp</a></div></div>`; }).join('')}</div>`}${back}
      <div class="small faint mt">${window.LHNative && window.LHNative.notify ? `Rent reminders on this phone are ${rentNotesOn() ? 'on' : 'off'}.` : 'Your phone can remind you when rent is due (Android app).'} <a href="#/reminders" data-action="closeSheet">Reminder settings</a></div>`);
  }

  function newNoticeSheet(o = {}) {
    const tpl = o.tpl || 'general';
    const tt = o.tenant ? byId(state.tenants, o.tenant) : null;
    const T0 = LH.templates.find((x) => x.id === tpl);
    const fill = (s) => {
      // Signed by the management (older drafts used {landlord}); never the landlord's own name.
      const sign = tt ? signoffFor(tt) : signoffForMany(Array.isArray(o.audience) ? o.audience : activeTenants().map((x) => x.id));
      let out = s.replace(/\{(landlord|signoff)\}/g, sign).replace(/\{phone\}/g, LH.prettyPhone(state.landlord.phone));
      for (const [k, v] of Object.entries(o.fills || {})) if (v) out = out.split(k).join(v);
      if (tt) { const a = acct(tt); out = out.replace(/\{tenant\}/g, tt.name).replace(/\{unit\}/g, unitOf(tt).label).replace(/\{amount\}/g, money(Math.max(0, a.balance))).replace(/\{due\}/g, LH.fmtFormal(a.dueDate)); }
      return out.replace(/\{tenant\}/g, '[tenant name]').replace(/\{unit\}/g, '[house or room]').replace(/\{amount\}/g, '[amount]').replace(/\{due\}/g, '[due date]');
    };
    // Who is ticked: everyone by default, or the one tenant the notice was opened for.
    const all = activeTenants();
    const picked = new Set(Array.isArray(o.audience) ? o.audience : tt ? [tt.id] : all.map((t) => t.id));
    const allOn = all.length > 0 && all.every((t) => picked.has(t.id));
    openSheet(`${sheetHead('New notice')}
      <form data-form="sendNotice">
        <div class="field"><span class="label">Start from</span><div class="chips">${LH.templates.map((x) => `<button type="button" class="chip${x.id === tpl ? ' active' : ''}" data-action="pickTemplate" data-tpl="${x.id}" data-tenant="${esc(tt ? tt.id : '')}">${x.name}</button>`).join('')}</div></div>
        <fieldset class="field recipients">
          <legend class="label">Send to</legend>
          <button type="button" class="pick-toggle" data-action="togglePicks" aria-expanded="false" aria-controls="pick-panel">
            <span class="at-icon">${icon('users')}</span>
            <span class="grow"><span class="pick-summary" id="pick-summary">${pickSummary([...picked], all)}</span><span class="pick-sub">Tap to choose who gets it</span></span>
            <span class="pick-caret" aria-hidden="true">${icon('chev')}</span>
          </button>
          <div class="pick-panel" id="pick-panel"><div class="pick-inner">
          <label class="pick-all"><input type="checkbox" data-input="pickAll" ${allOn ? 'checked' : ''}><span class="pick-box" aria-hidden="true">${icon('check', 'sm')}</span><span class="grow"><strong>Select all tenants</strong><span class="pick-sub">${all.length} tenants</span></span></label>
          <div class="pick-props"><span class="pick-hint">Or tick everyone in one building:</span><div class="chips">${liveProps().map((p) => `<button type="button" class="chip" data-action="pickProperty" data-id="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div></div>
          <div class="pick-list">${all.map((t) => `<label class="pick-row"><input type="checkbox" name="to" value="${esc(t.id)}" data-input="pickOne" ${picked.has(t.id) ? 'checked' : ''}><span class="pick-box" aria-hidden="true">${icon('check', 'sm')}</span><span class="grow"><span class="pick-name">${esc(t.name)}</span><span class="pick-sub">${esc(where(t))}</span></span></label>`).join('')}</div>
          <div class="pick-count" id="pick-count" aria-live="polite">${pickCountText(picked.size, all.length)}</div>
          <button type="button" class="btn block mt-s" data-action="togglePicks">Done</button>
          </div></div>
        </fieldset>
        <label class="field"><span class="label">Title</span><input class="input" name="title" required value="${esc(fill(T0.title))}" placeholder="e.g. Gate code changing on Friday"></label>
        <label class="field"><span class="label">Message</span><textarea class="input" name="body" required placeholder="Write your notice in plain words.">${esc(fill(T0.body))}</textarea>
          ${/\[/.test(T0.body + T0.title) ? '<div class="help">Replace the words in [brackets] before sending.</div>' : ''}</label>
        <div class="field"><span class="label">Send by</span><div class="seg">
          <label><input type="checkbox" name="ch" value="app" checked><span>App</span></label>
          <label><input type="checkbox" name="ch" value="whatsapp" checked><span>WhatsApp</span></label>
          <label><input type="checkbox" name="ch" value="sms"><span>SMS</span></label>
        </div></div>
        <button class="btn primary block lg" type="submit">${icon('send')}Save and send</button>
      </form>`);
  }
  // WhatsApp and SMS only send from the landlord's own phone, so each tenant gets a Send button.
  function noticeSendSheet(id) {
    const n = byId(state.notices, id); if (!n) return;
    const list = audienceTenants(n.audience), sent = n.sentTo || [], text = `${n.title.toUpperCase()}\n\n${n.body}`, sms = !n.channels.includes('whatsapp');
    openSheet(`${sheetHead('Send the notice')}
      <p class="small muted" style="margin:-4px 0 14px">${n.channels.includes('app') ? 'Tenants who use the app can already read it there. ' : ''}Tap Send next to each name. ${sms ? 'Your messages app' : 'WhatsApp'} opens with the notice written, and you tap send.</p>
      <div class="list">${list.map((t) => `<div class="row-wrap"><div class="row static"><span class="avatar">${initials(t.name)}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${LH.prettyPhone(t.phone)}</div></div></div>
        ${!sms && n.channels.includes('sms') ? `<a class="btn sm" href="${LH.smsLink(t.phone, text)}" data-after="noticed" data-n="${esc(n.id)}" data-id="${esc(t.id)}">SMS</a>` : ''}<a class="btn sm${sent.includes(t.id) ? '' : ' primary'}" href="${sms ? LH.smsLink(t.phone, text) : LH.waLink(t.phone, text)}" ${sms ? '' : 'target="_blank" rel="noopener"'} data-after="noticed" data-n="${esc(n.id)}" data-id="${esc(t.id)}">${sent.includes(t.id) ? 'Opened' : 'Send'}</a></div>`).join('')}</div>
      <button class="btn block mt" data-action="closeSheet">Done</button>`);
  }
  const pickCountText = (n, total) => (n === 0 ? 'Nobody ticked yet' : n === total ? `All ${total} tenants will get this notice` : `${n} tenant${n === 1 ? '' : 's'} will get this notice`);
  // What the closed drop-down says: "All 11 tenants", "Natasha Phiri", "Natasha Phiri and 2 others".
  function pickSummary(ids, all) {
    if (!ids.length) return 'Nobody chosen yet';
    if (ids.length === all.length) return `All ${all.length} tenants`;
    return audienceName(ids.length === 1 ? ids[0] : ids);
  }
  function syncPicks(form) {
    const boxes = [...form.querySelectorAll('input[name=to]')], on = boxes.filter((b) => b.checked);
    form.querySelector('[data-input=pickAll]').checked = on.length === boxes.length && on.length > 0;
    form.querySelector('#pick-count').textContent = pickCountText(on.length, boxes.length);
    form.querySelector('#pick-summary').textContent = pickSummary(on.map((b) => b.value), activeTenants());
  }

  function addTenantSheet(unitId) { tenantFormSheet(null, unitId); }

  /* One form for adding a tenant and for editing one later: every detail can be changed.
     The house/room list only offers the landlord's own (vacant ones, plus the tenant's current unit). */
  /* Where a tenant can live. Flats and houses are picked one by one; in a boarding house you pick
     the house, and the tenant is given its next free bed space. Value "h:<propertyId>|<house>". */
  const isBoarding = (u) => u && propOf(u).kind === 'boarding';
  const houseValue = (u) => `h:${u.propertyId}|${houseOf(u)}`;
  function placeChoices(t) {
    const groups = [];
    liveProps().forEach((p) => {
      const us = state.units.filter((u) => u.propertyId === p.id);
      const opts = [];
      us.filter((u) => !tenantIn(u) || (t && u.id === t.unitId)).forEach((u) => opts.push({ value: u.id, text: `${u.label} · ${money(rateNow(u).rent)}/${perLabel(u)}`, unit: u }));
      if (opts.length) groups.push({ label: p.name, opts });
    });
    return groups;
  }
  // Turns the choice into an actual bed or flat: keeps the tenant's own bed if they stay in the same house.
  function resolvePlace(value, t) {
    if (!String(value).startsWith('h:')) return value;
    const [pid, house] = value.slice(2).split('|');
    const inHouse = state.units.filter((u) => u.propertyId === pid && houseOf(u) === house);
    if (t && inHouse.some((u) => u.id === t.unitId)) return t.unitId;
    const free = inHouse.filter((u) => !tenantIn(u)).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    return free.length ? free[0].id : null;
  }
  function placeHelp(value, t) {
    const id = resolvePlace(value, t), u = byId(state.units, id || '');
    const house = value.slice(2).split('|')[1];
    if (!u) return `${house} is full.`;
    return t && t.unitId === id ? `Stays in ${u.label}.` : `They'll get the next free bed space: ${u.label}.`;
  }
  // A unit that stands for the choice (to know its rent and whether it's billed per term).
  const placeUnit = (value) => (String(value).startsWith('h:') ? byId(state.units, resolvePlace(value) || '') || state.units.find((u) => houseValue(u) === value) : unitById(value));

  const lineRow = (p = '') => `<div class="line-row"><div class="input-group grow"><span class="prefix">+260</span><input class="input" name="lines" type="tel" inputmode="tel" placeholder="97 123 4567" value="${p ? esc(LH.cleanPhone(p).slice(1)) : ''}" aria-label="Other phone line"></div><button type="button" class="icon-btn plain" data-action="removeLine" aria-label="Remove this line">${icon('x')}</button></div>`;
  // Cleans the extra lines: valid 10-digit numbers, no repeats, not the main number.
  const momoNameOf = (f) => String(f.get('momoName') || '').replace(/[^A-Za-z' .-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60);
  const readLines = (f, main) => [...new Set(f.getAll('lines').map(LH.cleanPhone).filter((p) => p.length === 10 && p !== main))];

  function tenantFormSheet(t, unitId) {
    const editing = !!t;
    const groups = placeChoices(t);
    const units = groups.flatMap((g) => g.opts);
    const pre = t ? t.unitId : unitId;
    let sel = pre; // the exact space that was tapped
    const due = t ? t.dueDay || 1 : 1;
    const every = t ? Math.max(1, Number(t.every) || 1) : Math.max(1, Number((unitById(unitId || '') || {}).every) || 1);
    if (!sel && units.length) sel = units[0].value;
    openSheet(`${sheetHead(editing ? `Edit ${first(t.name)}'s details` : 'Add a tenant')}
      <form data-form="${editing ? 'editTenant' : 'addTenant'}" autocomplete="off">
        ${editing ? `<input type="hidden" name="id" value="${esc(t.id)}">` : ''}
        <div id="new-person">
        <label class="field"><span class="label">Full name</span><input class="input" name="name" required maxlength="80" placeholder="e.g. Mapalo Chirwa" value="${editing ? esc(t.name) : ''}"></label>
        <label class="field"><span class="label">Phone number</span><div class="input-group"><span class="prefix">+260</span><input class="input" name="phone" type="tel" inputmode="tel" required placeholder="96 123 4567" data-input="phoneNet" value="${editing ? esc(LH.cleanPhone(t.phone).slice(1)) : ''}"></div><div class="help" id="net-help">${editing ? 'Their app account uses this number to sign in.' : 'After saving, you can send them a link to join you on the app.'}</div></label>
        <label class="field"><span class="label">Name on their line <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="momoName" maxlength="60" autocapitalize="characters" placeholder="e.g. MAPALO CHIRWA" value="${editing ? esc(t.momoName || '') : ''}"><div class="help">The name the line is registered in: what MoMo or Airtel shows when they send money.</div></label>
        <div class="field"><span class="label">Other lines they pay from <span class="faint" style="font-weight:400">(optional)</span></span>
          <div class="lines" id="lines">${(editing ? t.lines || [] : []).map(lineRow).join('')}</div>
          <button type="button" class="btn sm block mt-s" data-action="addLine">${icon('plus', 'sm')}Add another line</button>
          <div class="help">Add every MTN, Airtel or Zamtel number they might send rent from. Money from any of these lines is matched to ${editing ? esc(first(t.name)) : 'this tenant'}.</div></div>
        </div>
        ${editing ? `<div class="field"><span class="label">Where they live</span><div class="card pad" style="background:var(--surface-2)"><strong>${esc(where(t))}</strong></div><input type="hidden" name="unit" value="${esc(t.unitId)}"></div>` : `
        <fieldset class="field" ${pastTenants().length ? '' : 'hidden'}><legend class="label">Who is moving in?</legend><div class="seg">
          <label><input type="radio" name="who" value="new" checked data-input="whoMoves"><span>Someone new</span></label>
          <label><input type="radio" name="who" value="returning" data-input="whoMoves"><span>Someone who rented before</span></label>
        </div>
        <label class="field mt-s" id="returning-field" hidden><span class="label">Who is coming back?</span><select class="input" name="returning" disabled>${pastTenants().map((x) => `<option value="${esc(x.id)}">${esc(x.name)} · left ${fmtDate(parse(x.ended))}</option>`).join('')}</select><div class="help">Their past tenancies and payments stay with them.</div></label></fieldset>`}
        <label class="field" ${editing ? 'hidden' : ''}><span class="label">Where will they live?</span><select class="input" name="unit" required data-input="tenantUnit" ${editing ? 'disabled' : ''}>
          ${units.length ? groups.map((g) => `<optgroup label="${esc(g.label)}">${g.opts.map((o) => `<option value="${esc(o.value)}" ${o.value === sel ? 'selected' : ''}>${esc(o.text)}</option>`).join('')}</optgroup>`).join('') : '<option value="">Nothing empty — add a house or room first</option>'}
        </select><div class="help" id="place-help">${String(sel).startsWith('h:') ? placeHelp(sel, t) : ''}</div></label>
        <label class="field"><span class="label">Moves in</span><input class="input" type="date" name="since" value="${editing ? esc(t.since) : iso(T())}" required></label>
        <div class="field">
          <label class="label" for="due-day">Rent due on (day of the month)</label>
          <div class="due-row"><input class="input due-input num" id="due-day" name="dueDay" type="number" inputmode="numeric" min="1" max="31" step="1" required value="${due}" data-input="dueDay"><span class="due-said" id="due-said">${dueSaid(due)}</span></div>
          <div class="chips mt-s" aria-label="Common due days">${[[1, '1st'], [5, '5th'], [10, '10th'], [15, '15th'], [25, '25th'], [31, 'Last day']].map(([v, l]) => `<button type="button" class="chip${v === due ? ' active' : ''}" data-action="setDueDay" data-v="${v}">${l}</button>`).join('')}</div>
          <div class="help">Type any day from 1 to 31. In shorter months, rent falls due on the last day.</div>
        </div>
        <div class="field" id="every-field" ${placeUnit(sel) && placeUnit(sel).period === 'term' ? 'hidden' : ''}>
          <label class="label" for="every">How often do they pay?</label>
          <div class="due-row"><span class="due-pre">Every</span><input class="input due-input num" id="every" name="every" type="number" inputmode="numeric" min="1" max="24" step="1" required value="${every}" data-input="every"><span class="due-said" id="every-said">${everySaid(every, sel)}</span></div>
          <div class="chips mt-s" aria-label="Common choices">${[[1, 'Monthly'], [2, '2 months'], [3, '3 months'], [6, '6 months'], [12, 'Yearly']].map(([v, l]) => `<button type="button" class="chip${v === every ? ' active' : ''}" data-action="setEvery" data-v="${v}">${l}</button>`).join('')}</div>
          <div class="help">The app charges them on the due day once in each period, and keeps doing so automatically.</div>
        </div>
        <div class="banner" id="term-note" style="margin:0 0 14px" ${placeUnit(sel) && placeUnit(sel).period === 'term' ? '' : 'hidden'}>${icon('info', 'sm')}<span>This bed is paid per term (January, May and September), so it doesn't need a payment period.</span></div>
        <div class="btn-row">
          <label class="field" style="flex:1"><span class="label">Deposit</span><div class="input-group"><span class="prefix">K</span><input class="input" name="deposit" type="number" inputmode="decimal" min="0" value="${editing ? t.deposit || 0 : 0}"></div></label>
        </div>
        <fieldset class="field"><legend class="label">When to remind them about rent</legend>
          <div class="seg"><label><input type="radio" name="remindMode" value="usual" ${t && t.remind ? '' : 'checked'} data-input="remindMode"><span>Usual days</span></label><label><input type="radio" name="remindMode" value="own" ${t && t.remind ? 'checked' : ''} data-input="remindMode"><span>Choose days</span></label></div>
          <div class="help" id="remind-usual" ${t && t.remind ? 'hidden' : ''}>${esc(LH.remindWords(reminderSettings()))}.</div>
          <div id="remind-own" class="mt-s" ${t && t.remind ? '' : 'hidden'}>${remindBoxes(LH.remindFor(reminderSettings(), t))}</div>
        </fieldset>
        <button class="btn primary block lg" type="submit" ${units.length ? '' : 'disabled'}>${editing ? 'Save changes' : 'Add tenant'}</button>
      </form>`);
  }
  const unitById = (id) => byId(state.units, id);
  const everySaid = (n, unitId) => { n = Math.round(Number(n)); const u = placeUnit(unitId); if (!(n >= 1 && n <= 24)) return 'Choose 1 to 24 months'; const amt = u ? money((rateNow(u).rent + rateNow(u).service) * n) : ''; return n === 1 ? `month · ${amt} each time` : `months · ${amt} each time`; };
  const dueSaid = (d) => { d = Number(d); return d >= 1 && d <= 31 ? `The ${ordinal(d)} of every month${d > 28 ? ' (or the last day)' : ''}` : 'Choose a day from 1 to 31'; };

  /* ---------- Linking a tenant's own app account to this landlord ----------
     The landlord sends a personal link. It carries the tenant's details, so when the tenant opens it
     on their own phone and confirms their number, their account is joined to this landlord. */
  const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  const isLinked = (t) => !!t.linked || !t.invite; // tenants from before invites existed count as linked
  function inviteData(t) {
    if (!t.invite) { t.invite = { code: LH.uid('').slice(-8).toUpperCase(), at: iso(T()) }; save(); }
    const u = unitOf(t), p = propOf(u), L0 = state.landlord;
    return {
      c: t.invite.code,
      t: { id: t.id, name: t.name, phone: t.phone, unitId: t.unitId, since: t.since, dueDay: t.dueDay, every: t.every || 1, deposit: t.deposit || 0 },
      u: { id: u.id, label: u.label, rent: u.rent, period: u.period, service: u.service || 0, serviceName: u.serviceName || '', propertyId: u.propertyId, rates: (u.rates || []).slice(-24) },
      p: { id: p.id, name: p.name, area: p.area, kind: p.kind },
      l: { name: L0.name, phone: L0.phone, business: L0.business || '' },
    };
  }
  // The long link carries everything itself; used only when the laptop server can't make a short one.
  const longInviteLink = (t) => `${location.origin}${location.pathname}#/join/${b64u(JSON.stringify(inviteData(t)))}`;
  // A random value kept on this phone; the laptop server only lets this phone change the invites it made.
  function inviteSecret() {
    let v = lsGet('landlordhub.invitesecret');
    if (!v || !/^[A-Za-z0-9_-]{16,64}$/.test(v)) {
      const b = new Uint8Array(24); crypto.getRandomValues(b);
      v = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      lsSet('landlordhub.invitesecret', v);
    }
    return v;
  }
  // Short link, e.g. http://192.168.1.177:5173/j/7KQ2MD — the server keeps the details behind the code.
  async function shortInviteLink(t) {
    try {
      const r = await fetch('api/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: t.id, secret: inviteSecret(), data: inviteData(t) }) });
      if (!r.ok) throw new Error(r.status);
      const { code } = await r.json();
      return `${location.origin}/j/${code}`;
    } catch (e) { return null; }
  }
  // The message: a greeting, a blank line, then the link on a line of its own so it can be tapped.
  const inviteMessage = (t, link) => /invited=1/.test(link)
    ? `Dear ${t.name},\n\nRE: YOUR TENANCY RECORDS – ${unitOf(t).label.toUpperCase()}, ${propOf(unitOf(t)).name.toUpperCase()}\n\nPlease be advised that rent records, receipts and notices for ${propOf(unitOf(t)).name} are now kept on Landlord Hub.\n\nKindly tap the link below and sign in with your phone number, ${LH.prettyPhone(t.phone)}, to view your rent, receipts and notices:\n\n${link}\n\nYours faithfully,\n${signoffFor(t)}`
    : `Dear ${t.name},\n\nRE: YOUR TENANCY RECORDS – ${unitOf(t).label.toUpperCase()}, ${propOf(unitOf(t)).name.toUpperCase()}\n\nPlease be advised that rent records, receipts and notices for ${propOf(unitOf(t)).name} are now kept on Landlord Hub.\n\nKindly tap the link below to join as the tenant of ${unitOf(t).label}:\n\n${link}\n\nYours faithfully,\n${signoffFor(t)}`;
  async function inviteSheet(id, justAdded) {
    const t = byId(state.tenants, id); if (!t) return;
    openSheet(`${sheetHead(justAdded ? `${first(t.name)} has been added` : 'Invite to the app')}${loaderHTML('', `Making ${esc(first(t.name))}'s link…`, true)}`);
    const online = syncOn() && session.role === 'landlord';
    const link = online ? `${location.origin}${location.pathname}?invited=1` : (await shortInviteLink(t)) || longInviteLink(t);
    if (!sheetRoot.classList.contains('open')) return; // closed while waiting
    const msg = inviteMessage(t, link);
    setSheet(`${sheetHead(justAdded ? `${first(t.name)} has been added` : 'Invite to the app')}
      <div class="invite-hero"><span class="at-icon">${icon('link')}</span><div><strong>Send ${esc(first(t.name))} a link to join you</strong><div class="muted small">When ${esc(first(t.name))} opens it on their phone and confirms ${LH.prettyPhone(t.phone)}, their account is linked to yours. They'll see their rent and receipts, and you'll see them as your tenant.</div></div></div>
      <div class="field mt"><span class="label">The message ${esc(first(t.name))} will get</span>
        <div class="invite-msg">${esc(msg).replace(esc(link), `<a href="${esc(link)}" class="invite-url" id="invite-link" target="_blank" rel="noopener">${esc(link)}</a>`)}</div></div>
      ${/^(localhost|127\.|\[::1\])/.test(location.hostname) ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>This link starts with <strong>localhost</strong>, which only works on this computer. Open Landlord Hub from your phone's address (for example 192.168.1.177:5173) and send the invite from there.</span></div>` : ''}
      <div class="stack">
        <a class="btn primary block lg" href="${LH.waLink(t.phone, msg)}" target="_blank" rel="noopener" data-action="inviteSent" data-id="${esc(t.id)}">${icon('chat')}Send by WhatsApp</a>
        <a class="btn block" href="sms:+${LH.intl(t.phone)}?body=${encodeURIComponent(msg)}" data-action="inviteSent" data-id="${esc(t.id)}">${icon('sms')}Send by SMS</a>
        <button class="btn block" type="button" data-action="copyInvite" data-msg="${esc(msg)}">${icon('copy')}Copy message</button>
      </div>
      <p class="small faint mt">The link only works for ${LH.prettyPhone(t.phone)}. You can send it again from ${esc(first(t.name))}'s page at any time.</p>`);
  }

  /* ---------- Pay links (the link in a rent reminder) ----------
     Each tenant has one link, #/pay/{code}. After paying, the tenant opens it (no app, no sign-in) and
     pastes the message MTN or Airtel sent them. It arrives on the landlord's Home under "Waiting for you to
     confirm", where Check says what to look for in the landlord's own messages and compares the two.
     Between networks names, numbers and IDs don't line up, so the match is the amount and the time
     (LH.matchPayment). Needs the landlord's records online; the code is a long random one (LH.payToken). */
  const PUBLIC_APP = 'https://mukonkahaggai-droid.github.io/LandlordHub/';
  // Inside the Android app the page's own address (https://localhost) means nothing to a tenant.
  const appBase = () => (/^https?:$/.test(location.protocol) && !(location.hostname === 'localhost' && !location.port) ? `${location.origin}${location.pathname}` : PUBLIC_APP);
  const payLinkSent = {};
  /* Where rent is sent: the payout wallet, or the landlord's own number. An account that began from the sample
     records may still carry the sample wallet, which isn't theirs: never send a tenant's money there. */
  const SAMPLE_WALLET = '0966123456';
  const payTo = (L0) => (L0.payout && (LH.cleanPhone(L0.payout) !== SAMPLE_WALLET || LH.cleanPhone(L0.phone) === SAMPLE_WALLET) ? L0.payout : L0.phone);
  // Text someone wrote, with its web links made tappable. A pay link opens here, not in another window.
  function linkText(s) {
    return esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => {
      const pay = u.match(/#\/pay\/([A-Za-z0-9]{20,40})$/);
      return pay ? `<a class="text-link" href="#/pay/${pay[1]}" data-action="closeSheet">${u}</a>` : `<a class="text-link" href="${u}" target="_blank" rel="noopener">${u}</a>`;
    });
  }
  function payLinkFor(t) {
    if (!t || !session || session.role !== 'landlord' || !syncOn() || !window.LHSync.setPayLink) return null;
    if (!t.payCode) { t.payCode = LH.payToken(); save(); }
    const a = acct(t), u = unitOf(t), pr = propOf(u), tn = LH.currentTenancy(state, t), L0 = state.landlord;
    const data = { lid: session.uid, tenantId: t.id, tenancyId: (tn && tn.id) || '', propertyId: u.propertyId, first: first(t.name),
      place: `${u.label}, ${pr.name}`, to: L0.business || L0.name, names: landlordNames(), phone: LH.prettyPhone(payTo(L0)),
      owed: a.nextAmount || a.per, due: iso(a.dueDate), at: iso(T()) };
    // Only sent again when something on it changed (amount owed, due date, names).
    const key = JSON.stringify(data);
    if (payLinkSent[t.payCode] !== key) { payLinkSent[t.payCode] = key; window.LHSync.setPayLink(t.payCode, data); }
    return `${appBase()}#/pay/${t.payCode}`;
  }
  const netOfMethod = (m) => ({ 'MTN MoMo': 'MTN', 'Airtel Money': 'Airtel', 'Zamtel Kwacha': 'Zamtel' }[m] || null);
  // "2026-11-17 14:13" → "14:13 on 17 Nov"
  const whenText = (s) => (s && s.length >= 16 ? `${s.slice(11, 16)} on ${fmtDay(parse(s.slice(0, 10)))}` : s ? fmtDay(parse(s.slice(0, 10))) : '');

  // The tenant's page.
  const payPages = {};
  const PAYSENT = 'landlordhub.paysent.';
  function payView(code) {
    const box = (inner) => `<div class="auth"><div class="auth-box pay-box"><div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>${inner}</div></div>`;
    if (!window.LHSync || !window.LHSync.getPayLink) return box(`<h1>This link can't open here</h1><p class="lede">Open it in Chrome or your phone's web browser.</p>`);
    let pg = payPages[code];
    if (!pg) {
      pg = payPages[code] = { loading: true };
      window.LHSync.getPayLink(code)
        .then((d) => { payPages[code] = d ? { data: d } : { gone: true }; render(); })
        .catch(() => { payPages[code] = { failed: true }; render(); });
    }
    if (pg.loading) return loaderHTML('Opening your rent link…', 'One moment.');
    if (pg.failed) return box(`<h1>We couldn't open this link</h1><p class="lede">Check that your phone has internet, then try again.</p><button class="btn primary block lg" data-action="retryPay" data-code="${esc(code)}">Try again</button>`);
    if (pg.gone) return box(`<h1>This link no longer works</h1><p class="lede">Ask your landlord to send you a new rent reminder.</p>`);
    const d = pg.data;
    if (pg.sent) {
      return box(`<div class="pay-done">${icon('check')}</div><h1>Sent to ${esc(d.to)}</h1>
        <p class="lede">${money(pg.sent.amount)}${pg.sent.net ? ` by ${esc(LH.wallet(pg.sent.net))}` : ''}. ${esc(d.to)} will check it against the message their phone got and confirm it. You don't need to do anything else.</p>
        <button class="btn block mt" data-action="payAnother" data-code="${esc(code)}">Report another payment</button>
        ${session ? '<a class="btn ghost block mt-s" href="#/home">Back to Landlord Hub</a>' : ''}`);
    }
    return box(`<h1>Paid your rent?</h1>
      <p class="lede">${esc(d.first)}, once you've paid ${esc(d.to)} for ${esc(d.place)}, send them the message MTN, Airtel or Zamtel sent you. They'll check it and confirm.</p>
      ${d.owed ? `<div class="pay-due"><span class="muted small">Rent${d.due ? ` due ${fmtDay(parse(d.due))}` : ''}</span><strong class="num">${money(d.owed)}</strong>${d.phone && LH.cleanPhone(d.phone) !== SAMPLE_WALLET ? `<span class="muted small">Pay to ${esc(d.phone)}</span>` : ''}</div>` : ''}
      <form data-form="payLink" data-code="${esc(code)}" novalidate>
        <label class="field"><span class="label">The message you got after paying</span>
          <textarea class="input" name="sms" rows="5" data-input="payPaste" placeholder="You have sent Money to … Amount K… Txn. ID : …"></textarea>
          <span class="help">In your messages, press and hold the MTN, Airtel or Zamtel message, tap Copy, then paste it here.</span></label>
        <div id="pay-read" aria-live="polite"></div>
        <details class="pay-manual" id="pay-manual"><summary>Can't paste it? Fill it in</summary>
          <label class="field"><span class="label">Amount you paid (K)</span><input class="input" name="amount" inputmode="decimal" autocomplete="off" placeholder="e.g. 1500"></label>
          <div class="field"><span class="label">You paid with</span><div class="seg">
            <label><input type="radio" name="net" value="MTN"><span>MTN MoMo</span></label>
            <label><input type="radio" name="net" value="Airtel"><span>Airtel Money</span></label>
            <label><input type="radio" name="net" value="Zamtel"><span>Zamtel</span></label>
          </div></div>
          <label class="field"><span class="label">When you paid</span><input class="input" type="datetime-local" name="when"><span class="help">As close as you can. Your landlord's app looks within 30 minutes of this time.</span></label>
          <label class="field"><span class="label">Transaction ID <span class="faint">(if you have it)</span></span><input class="input" name="ref" autocomplete="off" autocapitalize="characters"></label>
        </details>
        <label class="field"><span class="label">Number you paid from <span class="faint">(optional)</span></span><input class="input" name="from" inputmode="tel" autocomplete="tel" placeholder="e.g. 0971234567"></label>
        <label class="field"><span class="label">Note <span class="faint">(optional)</span></span><input class="input" name="note" maxlength="200" placeholder="e.g. Rent for January"></label>
        <div id="pay-err" aria-live="polite"></div>
        <button class="btn primary block lg" type="submit">${icon('send')}Send to ${esc(d.to)}</button>
      </form>
      <p class="small faint mt">Only ${esc(d.to)} sees what you send here.</p>
      ${session ? '<a class="btn ghost block" href="#/home">Back to Landlord Hub</a>' : ''}`);
  }
  // What the tenant pasted, read back to them as they paste it.
  function payReadHTML(text, d) {
    if (!text.trim()) return '';
    const m = LH.readMoneyText(text);
    if (!m) return `<div class="banner warn">${icon('info', 'sm')}<span>We couldn't read this message. Check it's the one from MTN, Airtel or Zamtel, or fill in the details under <strong>Can't paste it?</strong></span></div>`;
    if (m.kind === 'received') return `<div class="banner warn">${icon('info', 'sm')}<span>This is a message about money <strong>received</strong>. Paste the one about the money you <strong>sent</strong>.</span></div>`;
    const wrongName = m.toName && !m.nameUnsure && d && (d.names || []).length && !LH.paidToLandlord(m, d.names);
    return `<div class="pay-read card pad">
      <div class="small muted">We read:</div>
      <dl class="kv mt-s"><dt>Amount</dt><dd>${money(m.amount)}</dd>
        ${m.net ? `<dt>Paid with</dt><dd>${esc(LH.wallet(m.net))}</dd>` : ''}
        ${m.time || m.date ? `<dt>When</dt><dd>${esc(whenText(m.time || m.date))}</dd>` : ''}
        ${m.toName ? `<dt>${m.nameUnsure ? 'Name on it' : 'To'}</dt><dd>${esc(m.toName)}</dd>` : ''}
        ${m.ref ? `<dt>Transaction ID</dt><dd>${esc(m.ref)}</dd>` : ''}</dl>
      ${wrongName ? `<div class="banner warn">${icon('info', 'sm')}<span>This went to <strong>${esc(m.toName)}</strong>. Is that ${esc(d.to)}? If not, your landlord won't find this payment.</span></div>` : ''}
    </div>`;
  }
  async function sendPayLink(f, form) {
    const code = form.dataset.code, pg = payPages[code]; if (!pg || !pg.data || pg.busy) return;
    const d = pg.data, errBox = form.querySelector('#pay-err');
    const fail = (msg) => { errBox.innerHTML = `<div class="banner warn">${icon('info', 'sm')}<span>${msg}</span></div>`; };
    const sms = String(f.get('sms') || '').trim().slice(0, 800);
    const m = sms ? LH.readMoneyText(sms) : null;
    if (m && m.kind === 'received') return fail('That message is about money received. Paste the one about the money you sent.');
    const read = m && m.kind === 'sent' ? m : null;
    const amount = Math.round((Number(String(f.get('amount') || '').replace(/[^\d.]/g, '')) || (read && read.amount) || 0) * 100) / 100;
    const when = String(f.get('when') || '').replace('T', ' ').slice(0, 16) || (read && read.time) || '';
    const net = f.get('net') || (read && read.net) || '';
    const ref = (String(f.get('ref') || '').trim() || (read && read.ref) || '').toUpperCase().slice(0, 60);
    const fromPhone = LH.cleanPhone(f.get('from') || '');
    if (!amount || amount <= 0 || amount >= 1e8) { form.querySelector('#pay-manual').open = true; return fail(sms ? "We couldn't find the amount in that message. Fill it in under <strong>Can't paste it?</strong>" : 'Paste the message you got, or fill in the amount you paid.'); }
    if (!sms && !when) { form.querySelector('#pay-manual').open = true; return fail('Say when you paid, so it can be found.'); }
    // The networks write Zambian time, whatever this phone's clock is set to.
    if (when && new Date(when.replace(' ', 'T') + (read && when === read.time ? ':00+02:00' : '')).getTime() > Date.now() + 10 * 6e4) { form.querySelector('#pay-manual').open = true; return fail("That time hasn't come yet. Say when you paid."); }
    if (fromPhone && !/^0\d{9}$/.test(fromPhone)) return fail('That phone number doesn\'t look right. It should be 10 digits, like 0971234567.');
    const done = (() => { try { return JSON.parse(localStorage.getItem(PAYSENT + code)) || []; } catch (e) { return []; } })();
    if (ref && done.includes(ref)) return fail('You already sent this payment. It is waiting for your landlord to confirm.');
    const p = pg.draft && pg.draft.amount === amount && pg.draft.ref === ref ? pg.draft : {
      id: LH.uid('p'), tenantId: d.tenantId, tenancyId: d.tenancyId || '', propertyId: d.propertyId, amount,
      date: when ? when.slice(0, 10) : iso(T()), method: LH.wallet(net), ref, by: 'link', byName: d.first, status: 'pending',
      note: String(f.get('note') || '').trim().slice(0, 200), at: Date.now(), link: code, sms, sentAt: when, fromPhone,
      toPhone: (read && read.toPhone) || '',
    };
    if (pg.draft !== p) pg.slow = false;
    pg.draft = p; pg.busy = true;
    const btn = form.querySelector('[type=submit]'); btn.disabled = true; errBox.innerHTML = '';
    const arrived = () => {
      if (ref) { try { localStorage.setItem(PAYSENT + code, JSON.stringify(done.concat(ref).slice(-20))); } catch (e) {} }
      pg.sent = { amount, net }; pg.draft = null; pg.slow = false; render(); window.scrollTo(0, 0);
    };
    try {
      await Promise.race([window.LHSync.reportLinkPayment(d.lid, p), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 20000))]);
      arrived();
    } catch (e) {
      // A slow first try can still get through. Sending the same one again is then refused, because it is already there.
      if (pg.slow && e && e.code === 'permission-denied') return arrived();
      if (e && e.message === 'timeout') pg.slow = true;
      fail(navigator.onLine === false ? 'No internet. Connect and tap Send again.' : "It didn't send. Check your internet and tap Send again.");
    } finally { pg.busy = false; btn.disabled = false; }
  }

  /* The landlord's Check. In the Android app it finds the MoMo / Airtel / Zamtel message on the phone and
     shows it here, so the landlord never leaves Landlord Hub. A web browser isn't allowed to read SMS, so
     there it says what to look for and compares a pasted message. */
  const canFindSms = () => !!(window.LHNative && window.LHNative.inbox);
  let smsFound = [], smsSaw = null; // smsSaw: what the phone let the app see, to explain an empty result
  /* What is being checked: a payment the tenant reported, or (id "rent:<tenant>") the tenant's rent itself, when the
     landlord looks on their own. The tenant never has to report anything. */
  function smsFor(id) {
    const p = byId(state.payments, id); if (p || !/^rent:/.test(id)) return p;
    const t = byId(state.tenants, id.slice(5)); if (!t) return null;
    const a = acct(t);
    return { id, draft: true, tenantId: t.id, amount: a.balance > 0 ? a.balance : a.per, per: a.per, due: a.dueDate };
  }
  function rentCheckSheet(tid) {
    const t = byId(state.tenants, tid); if (!t || !canFindSms()) return;
    const a = acct(t);
    openSheet(`${sheetHead(`Check ${first(t.name)}'s rent`)}
      <div class="small muted" style="margin:-6px 0 12px">${a.balance > 0 ? `${money(a.balance)} owed, due ${fmtDay(a.dueDate)}.` : `Nothing owed. Looking for ${money(a.per)} paid ahead.`}</div>
      <div id="sms-find" data-id="rent:${esc(t.id)}" aria-live="polite"></div>`);
    smsFind(`rent:${t.id}`);
  }
  // Messages for this tenant's rent that aren't recorded yet and aren't clearly from another tenant.
  async function findRentSms(p) {
    const t = byId(state.tenants, p.tenantId), today = T().getTime();
    const from = Math.min(p.due.getTime() - 10 * 864e5, today - 14 * 864e5);
    const all = smsSaw = await window.LHNative.inbox.find(from, Date.now() + 6e4);
    const other = (x) => x && x.id !== t.id;
    return LH.findTenantSms({ amounts: [p.amount, p.per], phones: [t.phone, ...(t.lines || [])].filter(Boolean), names: [t.name, t.momoName].filter(Boolean),
      skip: (g) => alreadySms(g) || other(tenantByLine(g.phone && LH.cleanPhone(g.phone))) || (!g.phone && other(tenantByName(g.name))) }, all, 3);
  }
  const alreadySms = (g) => LH.standing(state.payments).some((x) => x.status === 'confirmed' && refTaken(x, g.ref));
  function recordFoundSms(tid, m) {
    if (alreadySms(m.got)) return toast('This message is already recorded');
    const t = byId(state.tenants, tid), g = m.got;
    const p = addPayment({ tenantId: tid, amount: g.amount, date: g.date && g.date <= iso(T()) ? g.date : iso(T()), method: LH.wallet(g.net), ref: g.ref || '', by: 'landlord', byName: me().name, status: 'confirmed', smsKey: smsKey(g), verified: 'sms', smsTxn: g.ref || '', smsDate: g.time || '' });
    log(`Confirmed ${money(p.amount)} from ${t.name} with its payment message`);
    save(); openSheet(''); paidSheet(p, `${t.name} · ${p.method}`);
  }
  const smsBox = (id) => { const el = document.getElementById('sms-find'); return el && el.dataset.id === id ? el : null; };
  const smsByHand = (id, main) => /^rent:/.test(id) ? `<button class="btn block mt" data-action="recordPayment" data-id="${esc(id.slice(5))}">Confirm manually</button>` : `<div class="btn-row mt"><button class="btn${main ? ' primary' : ''}" data-action="confirmPending" data-id="${esc(id)}">Confirm manually</button><button class="btn" data-action="rejectPending" data-id="${esc(id)}">Not received</button></div>`;
  async function smsFind(id, asked, wide) {
    const p = smsFor(id), N = window.LHNative.inbox; let box = smsBox(id);
    if (!p || !box) return;
    const st = await N.state().catch(() => 'denied');
    if (!(box = smsBox(id))) return; // closed meanwhile
    if (st !== 'granted') {
      const no = st === 'denied' || asked;
      box.innerHTML = `<div class="card pad"><strong>${no ? "Landlord Hub can't look for the message" : 'Let Landlord Hub find the message?'}</strong>
        <p class="small muted mt-s">${no
          ? 'SMS is not allowed for Landlord Hub on this phone. You can allow it, or confirm the payment yourself.'
          : 'To show your payment message here, Landlord Hub needs to read SMS. It only looks for "money received" messages from MTN MoMo, Airtel Money and Zamtel, and only when you tap Check. Messages from people are not read, and no message is sent anywhere.'}</p>
        ${st === 'denied'
          ? `<button class="btn primary block mt" data-action="smsSettings">Open Landlord Hub settings</button><p class="small muted mt-s">Tap <strong>Permissions</strong>, then <strong>SMS</strong>, then <strong>Allow</strong>. Come back and tap Try again.</p><button class="btn block mt-s" data-action="smsRetry" data-id="${esc(id)}">Try again</button>`
          : `<button class="btn primary block mt" data-action="smsAllow" data-id="${esc(id)}">${no ? 'Ask again' : 'Continue'}</button>`}</div>${smsByHand(id)}`;
      return;
    }
    box.innerHTML = loaderHTML('', 'Looking for the message…', true);
    try {
      if (p.draft) smsFound = await findRentSms(p);
      else {
        /* Within 30 minutes of when the tenant paid (LH.findPaymentSms goes by the time written in the message).
           An SMS can arrive late, so the phone is asked for a few days after it too. */
        const c = payClaim(p), day = parse(p.date).getTime(), at = c.time && !wide ? new Date(c.time.replace(' ', 'T')).getTime() : NaN;
        const from = wide ? day - 864e5 : at ? at - LH.SMS_WINDOW * 6e4 - 6e4 : day;
        smsSaw = await N.find(from, (at || day) + 4 * 864e5);
        smsFound = LH.findPaymentSms(c, smsSaw, { wide, used: (g) => alreadySms(g) });
      }
    } catch (e) {
      if ((box = smsBox(id))) box.innerHTML = `<div class="banner warn">${icon('info', 'sm')}<span>Your messages couldn't be read just now.</span></div><button class="btn block mt" data-action="smsRetry" data-id="${esc(id)}">Try again</button>${smsByHand(id)}`;
      return;
    }
    smsShow(id, wide);
  }
  // Nothing fits: say what the phone did show, so it's clear whether the message is missing or being kept from the app.
  function smsSawHTML() {
    const s = smsSaw; if (!s || s.total == null) return '';
    const line = (h) => `<div class="banner warn" style="margin:12px 0 0">${icon('info', 'sm')}<span>${h}</span></div>`;
    const set = `<button class="btn block mt" data-action="smsSettings">Open Landlord Hub settings</button>`;
    if (!s.total) return line('<strong>This phone is not showing Landlord Hub any SMS at all.</strong> Open settings, tap Permissions, then SMS, and allow it. If it is already allowed, your phone may be blocking it.') + set;
    if (!s.newest) return line(`<strong>Landlord Hub can see ${s.total} SMS on this phone, but none of them is a payment message.</strong> If you can see one in your messages app, the phone is hiding it. On Xiaomi, Redmi and POCO phones, look under Other permissions and allow <strong>Notification SMS</strong> or <strong>Service SMS</strong>.`) + set;
    const d = new Date(s.newest.date), z = (n) => String(n).padStart(2, '0');
    return line(`The newest payment message Landlord Hub can see is from <strong>${esc(s.newest.from)}</strong>, ${z(d.getHours())}:${z(d.getMinutes())} on ${fmtDay(d)}.${s.length ? ` It looked at ${s.length} around this time, and none was for this payment.` : ''}`);
  }
  function smsShow(id, wide) {
    const p = smsFor(id), box = smsBox(id); if (!p || !box) return;
    const c = p.draft ? null : payClaim(p);
    const t = byId(state.tenants, p.tenantId), who = esc(t ? first(t.name) : 'the tenant');
    if (!smsFound.length) {
      box.innerHTML = `<div class="card pad"><strong>No matching message found</strong><p class="small muted mt-s">There is no other message from MTN MoMo, Airtel Money or Zamtel on this phone ${p.draft ? `for ${money(p.amount)}${p.per !== p.amount ? ` or ${money(p.per)}` : ''}, or from ${who}'s number or name, since ${fmtDay(new Date(Math.min(p.due.getTime() - 10 * 864e5, T().getTime() - 14 * 864e5)))}` : `for ${money(p.amount)} ${wide ? 'from the day before to the day after' : c.time ? `within ${LH.SMS_WINDOW} minutes of ${esc(whenText(c.time))}, when ${who} says they paid` : `on ${fmtDay(parse(p.date))}, the day ${who} says they paid`}`}. It may be on another phone or SIM, not have arrived yet, or have been deleted.</p>${smsSawHTML()}<button class="btn block mt" data-action="smsRetry" data-id="${esc(id)}">Look again</button>${!p.draft && !wide ? `<button class="btn ghost block mt-s" data-action="smsWide" data-id="${esc(id)}">Look at the days around it</button>` : ''}</div>${smsByHand(id)}`;
      return;
    }
    box.innerHTML = smsFound.map((m, i) => {
      const v = m.result.verdict, d = new Date(m.date), ref = (m.got.ref || '').toUpperCase();
      // One message can only pay one rent: it may already be recorded, for this tenant or another.
      const used = ref && LH.standing(state.payments).find((x) => x.id !== p.id && x.status === 'confirmed' && [x.ref, x.smsTxn].some((r) => r && r.toUpperCase() === ref));
      const ut = used && byId(state.tenants, used.tenantId);
      const head = used ? ['overdue', 'x', 'Already recorded'] : { match: ['paid', 'check', 'This matches'], unsure: ['partial', 'info', 'Check this before you confirm'], differs: ['partial', 'info', p.draft ? 'Same amount, but from someone else' : 'Same amount, but not the same details'] }[v];
      // Written in by hand earlier, so with no transaction ID to compare.
      const twin = p.draft && state.payments.find((x) => x.tenantId === p.tenantId && x.status === 'confirmed' && Math.abs(x.amount - m.got.amount) < 0.005 && Math.abs(LH.daysBetween(parse(x.date), parse(m.got.date))) <= 1);
      return `<div class="card pad sms-card"><div class="between"><strong>${esc(LH.wallet(m.got.net))}</strong><span class="small muted">${/^\d+$/.test(m.from) ? `from ${esc(m.from)} · ` : ''}${fmtDay(d)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</span></div>
        <div class="sms-body">${esc(m.body)}</div>
        ${(m.also || []).map((b) => `<details class="mt-s"><summary class="small">Show the second message for this payment</summary><div class="sms-body mt-s">${esc(b)}</div></details>`).join('')}
        <div class="pay-verdict ${head[0]}">${icon(head[1], 'sm')}<strong>${head[2]}</strong></div>
        ${used ? `<p class="small mt-s">This message was already used for ${esc(ut ? ut.name : 'another tenant')}'s ${money(used.amount)} on ${fmtDay(parse(used.date))}, so it can't be used again.</p>`
          : `<ul class="pay-checks">${m.result.checks.map((x) => `<li class="${x.ok === true ? 'ok' : x.ok === false ? 'bad' : 'meh'}">${icon(x.ok === true ? 'check' : x.ok === false ? 'x' : 'info', 'sm')}<span>${esc(x.text)}</span></li>`).join('')}</ul>
        ${twin ? `<p class="small mt-s"><strong>You already have ${money(twin.amount)} from ${who} on ${fmtDay(parse(twin.date))}.</strong> This may be the same payment.</p>` : ''}
        <button class="btn ${v === 'match' ? 'primary ' : ''}block mt" data-action="smsConfirm" data-id="${esc(id)}" data-i="${i}">Confirm this is the payment</button>`}
        <button class="btn ghost block mt-s" data-action="smsNot" data-id="${esc(id)}" data-i="${i}">Not this one</button></div>`;
    }).join('') + `<p class="small muted mt">None of these?</p>${smsByHand(id)}`;
  }

  function payClaim(p) {
    const sent = p.sms ? LH.readMoneyText(p.sms) : null, t = byId(state.tenants, p.tenantId);
    return { amount: p.amount, time: p.sentAt || (sent && sent.time) || '', date: p.date, ref: p.ref, net: (sent && sent.net) || netOfMethod(p.method),
      toNet: (sent && sent.toNet) || (p.toPhone ? LH.network(p.toPhone) : null), fromPhone: p.fromPhone || '',
      names: t ? [t.name, t.momoName].filter(Boolean) : [], phones: t ? [t.phone, ...(t.lines || [])].filter(Boolean) : [] };
  }
  function payCheckSheet(id) {
    const p = byId(state.payments, id); if (!p) return;
    const t = byId(state.tenants, p.tenantId), who = t ? first(t.name) : 'the tenant', c = payClaim(p);
    const inbox = c.toNet ? `${LH.wallet(c.toNet)} messages` : 'MTN MoMo, Airtel Money or Zamtel messages';
    const hints = [];
    if (c.net && c.toNet && c.net !== c.toNet) {
      hints.push(c.toNet === 'Airtel'
        ? `${esc(who)} paid from ${esc(LH.wallet(c.net))}, so Airtel may not show their name or number. It may say <strong>NFS SETTLEMENT ACCOUNT</strong>. Go by the amount and the time.`
        : `${esc(who)} paid from ${esc(LH.wallet(c.net))}, so ${esc(LH.wallet(c.toNet))} shows their name but not their number, and a different transaction ID. Go by the amount and the time.`);
    } else if (c.net && c.toNet) {
      hints.push(`It should show ${esc(who)}'s name${c.fromPhone ? ` and ${LH.prettyPhone(c.fromPhone)}` : ''}${c.ref ? `, and the transaction ID <strong>${esc(c.ref)}</strong>` : ''}.`);
    }
    // Already recorded? (e.g. by the Android app's reader, or by hand)
    const twin = state.payments.find((x) => x.id !== p.id && x.tenantId === p.tenantId && x.status === 'confirmed'
      && ((p.ref && x.ref && x.ref.toUpperCase() === p.ref.toUpperCase()) || (Math.abs(x.amount - p.amount) < 0.005 && Math.abs(LH.daysBetween(parse(x.date), parse(p.date))) <= 1)));
    const twinNote = twin ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>You already have ${money(twin.amount)} from ${esc(who)} on ${fmtDay(parse(twin.date))}${twin.ref ? ` (${esc(twin.ref)})` : ''}. This may be the same payment.</span></div>` : '';
    if (canFindSms()) {
      openSheet(`${sheetHead(`Check ${who}'s payment`)}
        <div class="small muted" style="margin:-6px 0 12px">${esc(who)} says they paid <strong class="num" style="color:var(--text)">${money(p.amount)}</strong>${c.net ? ` by ${esc(LH.wallet(c.net))}` : ''}, ${c.time ? esc(whenText(c.time)) : fmtDay(parse(p.date))}.${p.note ? ` “${esc(p.note)}”` : ''}</div>
        ${twinNote}
        <div id="sms-find" data-id="${esc(p.id)}" aria-live="polite"></div>
        ${p.sms ? `<details class="mt"><summary class="small">The message ${esc(who)} sent you</summary><div class="prose small card pad mt-s" style="background:var(--surface-2)">${esc(p.sms)}</div></details>` : ''}`);
      smsFind(p.id);
      return;
    }
    openSheet(`${sheetHead(`Check ${who}'s payment`)}
      ${twinNote}
      <div class="card pad pay-look">
        <div class="small muted">Look in your ${esc(inbox)} for</div>
        <div class="pay-look-amt num">${money(p.amount)}</div>
        <div class="small">${c.time ? `received around <strong>${esc(whenText(c.time))}</strong>` : `received on <strong>${fmtDay(parse(p.date))}</strong>`}</div>
        ${hints.map((h) => `<div class="small muted mt-s">${h}</div>`).join('')}
      </div>
      <label class="field mt"><span class="label">Paste the message you got</span>
        <textarea class="input" rows="4" data-input="payCheck" data-id="${esc(p.id)}" placeholder="You have received ZMW … from …"></textarea>
        <span class="help">Press and hold the message, tap Copy, come back and paste it. We'll compare it with what ${esc(who)} sent.</span></label>
      <div id="pay-check" aria-live="polite"></div>
      ${p.sms ? `<details class="mt"><summary class="small">The message ${esc(who)} sent</summary><div class="prose small card pad mt-s" style="background:var(--surface-2)">${esc(p.sms)}</div></details>` : ''}
      ${p.note ? `<div class="small muted mt-s">${esc(who)} wrote: “${esc(p.note)}”</div>` : ''}
      <div class="btn-row mt"><button class="btn primary" data-action="confirmPending" data-id="${esc(p.id)}">${icon('check', 'sm')}Confirm</button><button class="btn" data-action="rejectPending" data-id="${esc(p.id)}">Not received</button></div>`);
  }
  function payCheckHTML(p, text) {
    if (!text.trim()) return '';
    const got = LH.readMoneyText(text);
    if (!got) return `<div class="banner warn">${icon('info', 'sm')}<span>We couldn't read this message. Compare it with the amount and time above yourself.</span></div>`;
    const r = LH.matchPayment(payClaim(p), got);
    const head = { match: ['paid', 'check', 'This matches. You can confirm it.'], differs: ['overdue', 'x', "This doesn't match. Check you pasted the right message."], unsure: ['partial', 'info', 'The amount matches, but nothing else could be compared. Check the time yourself.'] }[r.verdict];
    if (r.verdict === 'unsure' && !r.checks.some((x) => x.what === 'amount' && x.ok)) head[2] = 'Check the details yourself.';
    return `<div class="pay-verdict ${head[0]}">${icon(head[1], 'sm')}<strong>${head[2]}</strong></div>
      <ul class="pay-checks">${r.checks.map((x) => `<li class="${x.ok === true ? 'ok' : x.ok === false ? 'bad' : 'meh'}">${icon(x.ok === true ? 'check' : x.ok === false ? 'x' : 'info', 'sm')}<span>${esc(x.text)}</span></li>`).join('')}</ul>`;
  }

  // The screen a tenant sees after opening their invite link.
  // Short link (#/j/7KQ2MD): fetch the invite from the server, then show the same join screen.
  const shortJoins = {};
  function shortJoinView(code) {
    const brand = `<div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>`;
    const got = shortJoins[code];
    if (got && got.data) return joinView(null, got.data);
    if (got && got.failed) {
      return `<div class="auth"><div class="auth-box">${brand}<h1>We couldn't open this invite</h1><p class="lede">Make sure your phone is on the same Wi-Fi as your landlord's Landlord Hub, then tap the link again. If it still doesn't open, ask your landlord to send a new link.</p><button class="btn primary block lg" data-action="retryJoin" data-code="${esc(code)}">Try again</button></div></div>`;
    }
    if (!got) {
      shortJoins[code] = { loading: true };
      fetch(`api/invites/${encodeURIComponent(code)}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((x) => { shortJoins[code] = { data: x.data }; render(); })
        .catch(() => { shortJoins[code] = { failed: true }; render(); });
    }
    return loaderHTML('Opening your invite…', 'One moment.');
  }

  /* An invite link can be made by anyone, so nothing in it is trusted: every field is checked and
     rebuilt here, and anything that doesn't look right makes the whole link invalid. */
  function cleanInvite(d) {
    if (!d || typeof d !== 'object' || !d.t || !d.u || !d.p || !d.l) return null;
    const { t, u, p, l } = d;
    const ID = /^[A-Za-z0-9_-]{1,40}$/;
    const text = (v, max = 80) => String(v ?? '').replace(/[<>"&`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
    const num = (v, min, max) => { const x = Number(v); return typeof v !== 'boolean' && v !== '' && v != null && Number.isFinite(x) && x >= min && x <= max ? x : null; };
    if (![t.id, u.id, p.id].every((x) => ID.test(String(x)))) return null;
    const phone = LH.cleanPhone(t.phone), rent = num(u.rent, 0, 10000000), dueDay = num(t.dueDay, 1, 31);
    if (phone.length !== 10 || rent == null || dueDay == null) return null;
    return {
      c: String(d.c || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12),
      t: { id: t.id, name: text(t.name) || 'Tenant', phone, unitId: u.id, since: /^\d{4}-\d{2}-\d{2}$/.test(t.since) ? t.since : iso(T()), dueDay: Math.round(dueDay), every: Math.round(num(t.every, 1, 12) || 1), deposit: num(t.deposit, 0, 10000000) || 0 },
      u: { id: u.id, label: text(u.label) || 'Home', rent, period: u.period === 'term' ? 'term' : 'month', service: num(u.service, 0, 10000000) || 0, serviceName: text(u.serviceName), propertyId: p.id,
        rates: (Array.isArray(u.rates) ? u.rates : []).slice(-24).filter((c) => c && /^\d{4}-\d{2}-\d{2}$/.test(c.from) && num(c.rent, 0, 10000000) != null)
          .map((c) => ({ from: c.from, rent: num(c.rent, 0, 10000000), service: num(c.service, 0, 10000000) || 0 })).sort((a, b) => (a.from < b.from ? -1 : 1)) },
      p: { id: p.id, name: text(p.name) || 'Property', area: text(p.area), kind: ['flats', 'boarding', 'house', 'shops'].includes(p.kind) ? p.kind : 'flats' },
      l: { name: text(l.name) || 'Your landlord', phone: LH.cleanPhone(l.phone), business: text(l.business) },
    };
  }

  function joinView(code, pre) {
    let d = pre || null;
    if (!d) { try { d = JSON.parse(unb64u(code)); } catch (e) { d = null; } }
    d = cleanInvite(d);
    const brand = `<div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>`;
    if (!d || !d.t || !d.l) {
      return `<div class="auth"><div class="auth-box">${brand}<h1>This link doesn't work</h1><p class="lede">It may have been cut off when it was copied. Ask your landlord to send it again.</p><a class="btn primary block lg" href="#/home">Go to Landlord Hub</a></div></div>`;
    }
    ui.join = ui.join && ui.join.code === d.c ? ui.join : { code: d.c, step: 'phone', data: d };
    const j = ui.join, per = d.u.period === 'term' ? 'term' : (d.t.every || 1) > 1 ? `${d.t.every} months` : 'month';
    const card = `<div class="join-card">
        <div class="join-from"><span class="avatar">${initials(d.l.name)}</span><div><div class="r-cap" style="color:var(--muted)">Invitation from</div><strong>${esc(d.l.name)}</strong>${d.l.business ? `<div class="small muted">${esc(d.l.business)}</div>` : ''}</div></div>
        <dl class="kv mt">
          <dt>Tenant</dt><dd>${esc(d.t.name)}</dd>
          <dt>Home</dt><dd>${esc(d.u.label)}, ${esc(d.p.name)}</dd>
          <dt>Rent</dt><dd>${money((LH.rateAt(d.u, T()).rent + LH.rateAt(d.u, T()).service) * (d.u.period === 'term' ? 1 : d.t.every || 1))} ${per === 'month' || per === 'term' ? `a ${per}` : `every ${per}`}</dd>
          <dt>Due</dt><dd>${per === 'month' || per === 'term' ? `${ordinal(d.t.dueDay)} of each ${per}` : `${ordinal(d.t.dueDay)}, every ${per}`}</dd>
        </dl></div>`;
    if (j.step === 'otp') {
      return `<div class="auth"><div class="auth-box">${brand}
        <h1>Enter your code</h1><p class="lede">In the live app, a 6-digit code is sent by SMS to <strong>${LH.prettyPhone(d.t.phone)}</strong>.</p>
        <div class="banner warn" style="margin:0 0 18px">${icon('info', 'sm')}<span><strong>Demo mode: no SMS is sent.</strong> Use this code: <strong class="num" style="letter-spacing:.12em">${esc(j.otp)}</strong></span></div>
        <form data-form="joinOtp">
          <label class="field"><span class="sr">One-time code</span><input class="input otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus placeholder="••••••"></label>
          <button class="btn primary block lg" type="submit">Link my account</button>
          <button class="btn ghost block mt-s" type="button" data-action="joinBack">Back</button>
        </form></div></div>`;
    }
    return `<div class="auth"><div class="auth-box">${brand}
      <h1>Join ${esc(first(d.l.name))} on Landlord Hub</h1>
      <p class="lede">See your rent, tell your landlord when you pay, and keep every receipt in one place.</p>
      ${card}
      <form data-form="joinPhone" class="mt">
        <label class="field"><span class="label">Confirm your phone number</span><div class="input-group"><span class="prefix">+260</span><input class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="96 123 4567"></div><div class="help">Use the number ${esc(first(d.l.name))} has for you, ending in ${esc(d.t.phone.slice(-3))}.</div></label>
        <button class="btn primary block lg" type="submit">Continue</button>
      </form>
      <p class="small faint" style="margin-top:22px;text-align:center">Not you? Close this page. Nothing is shared until you confirm.</p>
    </div></div>`;
  }
  // Puts the tenant (and their unit and building, if this phone doesn't have them yet) into this phone's records, marked as linked.
  function acceptInvite(d) {
    if (!byId(state.properties, d.p.id)) state.properties.push({ ...d.p });
    if (!byId(state.units, d.u.id)) state.units.push({ ...d.u });
    let t = byId(state.tenants, d.t.id);
    if (!t) { t = { ...d.t }; state.tenants.push(t); }
    t.invite = t.invite || { code: d.c, at: iso(T()) };
    t.linked = { at: iso(T()) };
    state.activity.push({ id: LH.uid('a'), date: iso(T()), who: t.name, text: `${t.name} joined on the app and is now linked to ${d.l.name}`, at: Date.now() });
    save();
    return t;
  }

  function addPropertySheet() {
    openSheet(`${sheetHead('Add a property')}
      <form data-form="addProperty" autocomplete="off">
        <div class="field"><span class="label">What kind of property?</span><div class="seg">
          <label><input type="radio" name="kind" value="flats" checked data-input="propKind"><span>Flats or houses</span></label>
          <label><input type="radio" name="kind" value="boarding" data-input="propKind"><span>Boarding house</span></label>
          <label><input type="radio" name="kind" value="shops" data-input="propKind"><span>Shops</span></label>
        </div><div class="help">Choose this first: the questions change to match.</div></div>
        <label class="field"><span class="label">Property name</span><input class="input" name="name" required placeholder="e.g. Chelstone Flats"></label>
        <label class="field"><span class="label">Location</span><input class="input" name="area" required placeholder="e.g. Chelstone, Lusaka"></label>
        <button class="btn primary block lg" type="submit" id="prop-next">Save and add flats or houses</button>
        <p class="small faint mt" id="prop-next-help">Next you'll say how many flats or houses it has, their rent and how often tenants pay.</p>
      </form>`);
  }

  /* Rooms for a property: how many, and for each its name, how many spaces (people) it takes and
     the rent per space. Tapping "Check and add" shows what will be created; "Yes, add them" saves. */
  function roomsSheet(pid) {
    const p = byId(state.properties, pid); if (!p) return;
    const have = roomsOf(pid).length, term = p.kind === 'boarding';
    // Flats and houses: one tenancy each, so no "people per room"; rent per flat and how often they pay.
    const flats = oneEach(p), W1 = placeWord(p, 1), W2 = placeWord(p, 2);
    const n0 = have ? 1 : p.kind === 'boarding' ? 3 : p.kind === 'shops' ? 3 : 4;
    openSheet(`${sheetHead(flats ? (have ? `Add ${W2} to ${p.name}` : `${p.kind === 'shops' ? 'Shops' : 'Flats and houses'} at ${p.name}`) : have ? `Add rooms to ${p.name}` : `Rooms at ${p.name}`)}
      <form data-form="addRooms" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}">
        <div id="add-fields">
        <label class="field"><span class="label">How many ${have ? 'more ' : ''}${flats ? W2 : 'rooms'}?</span>
          <div class="due-row"><input class="input due-input num" name="rooms" type="number" inputmode="numeric" min="1" max="60" value="${n0}" data-input="roomCount"><span class="due-said">${p.kind === 'shops' ? 'shops' : p.kind === 'boarding' ? 'rooms' : 'flats or houses'}</span></div></label>
        <label class="field" ${flats ? 'hidden' : ''}><span class="label">People (spaces) in each room</span>
          <div class="due-row"><input class="input due-input num" name="spaces" type="number" inputmode="numeric" min="1" max="20" value="${term ? 2 : 1}" data-input="roomCount"><span class="due-said">${term ? 'beds per room' : 'per room (1 for a whole flat or shop)'}</span></div>
          <div class="help">You can change any single room below.</div></label>
        <label class="field" id="rent-each"><span class="label">${flats ? `Rent per ${W1}, per month` : `Rent per space, per ${term ? 'term' : 'month'}`}</span><div class="input-group"><span class="prefix">K</span><input class="input" name="rent" type="number" min="1" value="3500" data-input="roomCount"></div></label>
        ${flats ? `<div class="field"><label class="label" for="room-every">How often do they pay?</label>
          <div class="due-row"><span class="due-pre">Every</span><input class="input due-input num" id="room-every" name="every" type="number" inputmode="numeric" min="1" max="12" value="1" data-input="roomEvery"><span class="due-said" id="room-every-said">month</span></div>
          <div class="chips mt-s" aria-label="Common choices">${[[1, 'Every month'], [2, '2 months'], [3, '3 months'], [6, '6 months'], [12, 'Once a year']].map(([v, l]) => `<button type="button" class="chip${v === 1 ? ' active' : ''}" data-action="roomEveryPick" data-v="${v}">${l}</button>`).join('')}</div>
          <div class="help">Tenants you add here start with this. You can change it for any tenant.</div></div>` : ''}
        <label class="check same-rent"><input type="checkbox" name="sameRent" checked data-input="roomCount"><span><strong>${flats ? `Same rent for every ${W1}` : 'Same rent for every space'}</strong><span class="small muted" style="display:block">Untick to set a rent for each ${flats ? 'one' : 'room'}.</span></span></label>
        <div class="field"><span class="label">${flats ? `Each ${W1}` : 'Each room'}</span>
          <div class="room-head${flats ? ' no-spaces' : ''}"><span>Name</span><span>Spaces</span><span class="room-rent-col">Rent</span></div>
          <div class="unit-rent-list" id="room-rows"></div></div>
        <label class="field"><span class="label">Service charge per ${flats ? `${W1}, per month` : 'space'} <span class="faint" style="font-weight:400">(optional)</span></span><div class="input-group"><span class="prefix">K</span><input class="input" name="service" type="number" min="0" value="0"></div><div class="help">${p.kind === 'shops' ? 'For example security, cleaning or a share of ZESCO.' : 'For example LWSC water, ZESCO share or security.'}</div></label>
        ${term ? '<div class="help" style="margin:-6px 0 14px">Terms start in January, May and September.</div>' : ''}
        </div>
        <div id="add-review" class="add-review" hidden></div>
        <button class="btn primary block lg" type="submit" id="add-submit">Check and add</button>
        <button class="btn ghost block mt-s" type="button" data-action="addPropBack" id="add-back" hidden>Go back and change</button>
      </form>`);
    roomRows(sheetRoot.querySelector('form[data-form="addRooms"]'));
  }
  // One row per room: name, number of spaces, and (when rents differ) its rent per space.
  function roomRows(form) {
    const p = byId(state.properties, form.pid.value), have = roomsOf(p.id).length;
    const n = Math.min(60, Math.max(0, Math.round(Number(form.rooms.value) || 0)));
    const same = form.sameRent.checked;
    const flats = oneEach(p);
    const keep = [...form.querySelectorAll('#room-rows .room-row')].map((r) => ({ name: r.querySelector('[name=roomName]').value, spaces: r.querySelector('[name=roomSpaces]').value, rent: r.querySelector('[name=roomRent]').value, touched: r.dataset.touched === '1' }));
    let out = '';
    for (let i = 0; i < n; i++) {
      const k = keep[i] || {};
      const name = k.name && !/^(Flat|Shop|Room|House) \d+$/.test(k.name) ? k.name : `${roomWord(p)} ${have + i + 1}`;
      const spaces = k.touched ? k.spaces : form.spaces.value;
      out += `<div class="room-row" data-touched="${k.touched ? 1 : 0}"><span class="house-no num">${have + i + 1}</span>
        <label class="grow"><span class="sr">Name of room ${i + 1}</span><input class="input" name="roomName" value="${esc(name)}" required></label>
        <label class="room-spaces"${flats ? ' hidden' : ''}><span class="sr">Spaces in room ${i + 1}</span><input class="input num" name="roomSpaces" type="number" inputmode="numeric" min="1" max="20" value="${esc(flats ? 1 : spaces || 1)}" required data-input="roomSpaces"></label>
        <label class="room-rent-col"${same ? ' hidden' : ''}><span class="sr">Rent per space in room ${i + 1}</span><div class="input-group"><span class="prefix">K</span><input class="input num" name="roomRent" type="number" inputmode="decimal" min="1" value="${esc(k.rent || form.rent.value || '')}" ${same ? 'disabled' : ''} required></div></label></div>`;
    }
    form.querySelector('#room-rows').innerHTML = out;
    form.querySelector('#rent-each').hidden = !same;
    form.querySelectorAll('.room-rent-col').forEach((x) => { x.hidden = !same ? false : true; });
  }

  /* Edit one room: its name, how many spaces it has (never fewer than people living in it) and
     the rent per space, from a chosen start (earlier periods keep the old rent). */
  function editRoomSheet(roomId) {
    const room = (state.rooms || []).find((r) => r.id === roomId); if (!room) return;
    const p = byId(state.properties, room.propertyId), us = unitsIn(room);
    const taken = us.filter((u) => tenantIn(u)).length, term = (us[0] || {}).period === 'term';
    openSheet(`${sheetHead(`Edit ${room.name}`)}
      <form data-form="editRoom" autocomplete="off"><input type="hidden" name="id" value="${esc(room.id)}">
        <label class="field"><span class="label">Name of the room</span><input class="input" name="name" required value="${esc(room.name)}"></label>
        <div class="field"><label class="label" for="room-spaces">People (spaces) in this room</label>
          <div class="due-row"><input class="input due-input num" id="room-spaces" name="spaces" type="number" inputmode="numeric" min="${Math.max(1, taken)}" max="20" required value="${us.length}"><span class="due-said">${taken} ${taken === 1 ? 'person lives' : 'people live'} here now</span></div>
          <div class="help">${taken ? `Can't go below ${taken}: removing spaces only removes empty ones.` : 'Removing spaces only removes empty ones.'}</div></div>
        <label class="field"><span class="label">Rent per space, per ${term ? 'term' : 'month'}</span><div class="input-group"><span class="prefix">K</span><input class="input" name="rent" type="number" min="1" required value="${us[0] ? rateNow(us[0]).rent : ''}"></div><div class="help">Applies to every space in this room. To give one space its own rent, use Edit → Change rents one by one on the property.</div></label>
        <label class="field"><span class="label">If the rent changes, it starts</span>${startSelect(term)}</label>
        <button class="btn primary block lg" type="submit">Save room</button>
        ${us.every((u) => !tenantIn(u)) && !(state.tenancies || []).some((tn) => us.some((u) => u.id === tn.unitId)) ? `<button class="btn ghost block mt-s danger" type="button" data-action="deleteRoom" data-id="${esc(room.id)}">Delete this room</button>` : ''}
      </form>`);
  }
  // New spaces for a room (a single space is named after the room; several get "Bed 1", "Space 2"…).
  function addSpaces(room, p, count, rent, service, startNo) {
    const term = p.kind === 'boarding';
    for (let i = 0; i < count; i++) {
      const no = startNo + i;
      state.units.push({ id: LH.uid('U'), propertyId: p.id, roomId: room.id, spaceNo: no, house: room.name, label: '', rent, service, serviceName: 'Service charge', period: term ? 'term' : 'month' });
    }
    relabel(room, p);
  }
  // Space names follow the room: one space = the room's name; several = "Room 2 · Bed 1"…
  function relabel(room, p) {
    const us = unitsIn(room), many = us.length > 1;
    us.forEach((u, i) => { u.spaceNo = i + 1; u.house = room.name; u.label = many ? `${room.name} · ${spaceWord(p)} ${i + 1}` : room.name; });
  }

  // One row per house: its name and how many bed spaces it has.
  function houseRows(n, keep = []) {
    let out = '';
    for (let i = 0; i < n; i++) {
      const k = keep[i] || { name: `House ${i + 1}`, beds: 6 };
      out += `<div class="house-row"><span class="house-no num">${i + 1}</span>
        <label class="grow"><span class="sr">Name of house ${i + 1}</span><input class="input" name="houseName" value="${esc(k.name)}" required data-input="houseRentsSync"></label>
        <label class="house-beds"><span class="sr">Bed spaces in house ${i + 1}</span><input class="input num" name="houseBeds" type="number" inputmode="numeric" min="1" max="40" value="${k.beds}" required data-input="houseBeds"></label><span class="house-unit">beds</span></div>`;
    }
    return out;
  }
  // One row per flat, house or shop: its name and rent (when they don't all cost the same).
  function unitRentRows(form) {
    const kind = form.querySelector('[name=kind]:checked').value, word = kind === 'shops' ? 'Shop' : 'House';
    const n = Math.min(60, Math.max(0, Math.round(Number(form.count.value) || 0)));
    const keep = [...form.querySelectorAll('#unit-rents .unit-rent-row')].map((r) => ({ name: r.querySelector('[name=unitName]').value, rent: r.querySelector('[name=unitRent]').value }));
    let out = '';
    for (let i = 0; i < n; i++) {
      const k = keep[i] || {};
      // Untouched default names follow the kind of property ("House 2" ↔ "Shop 2").
      const name = !k.name || /^(House|Shop) \d+$/.test(k.name) ? `${word} ${i + 1}` : k.name;
      out += `<div class="unit-rent-row"><span class="house-no num">${i + 1}</span>
        <label class="grow"><span class="sr">Name of ${word.toLowerCase()} ${i + 1}</span><input class="input" name="unitName" value="${esc(name)}" required></label>
        <label class="unit-rent"><span class="sr">Rent for ${word.toLowerCase()} ${i + 1}</span><div class="input-group"><span class="prefix">K</span><input class="input num" name="unitRent" type="number" inputmode="decimal" min="1" value="${esc(k.rent || form.rent.value || '')}" required></div></label></div>`;
    }
    form.querySelector('#unit-rents').innerHTML = out;
  }
  // One rent per house in a boarding house, labelled with the house names typed above.
  function houseRentRows(form) {
    const names = [...form.querySelectorAll('[name=houseName]')].map((x) => x.value.trim() || 'House');
    const keep = [...form.querySelectorAll('#house-rents [name=houseRent]')].map((x) => x.value);
    form.querySelector('#house-rents').innerHTML = names.map((h, i) => `<div class="unit-rent-row"><span class="grow house-rent-name">${esc(h)}</span>
      <label class="unit-rent"><span class="sr">Rent per bed in ${esc(h)}</span><div class="input-group"><span class="prefix">K</span><input class="input num" name="houseRent" type="number" inputmode="decimal" min="1" value="${esc(keep[i] || form.bedRent.value || '')}" required></div></label></div>`).join('');
  }
  const houseTotal = (beds) => { const t = beds.reduce((s, b) => s + (Number(b) || 0), 0); return `${beds.length} house${beds.length === 1 ? '' : 's'} · <strong>${t} bed spaces</strong> in total`; };
  // Which house a bed space belongs to: saved on new ones; older ones are read from the name ("Room 1 · Bed A").
  const houseOf = (u) => u.house || (u.label.includes(' · ') ? u.label.split(' · ')[0] : 'Bed spaces');

  /* Edit a boarding house: its name, bed spaces and rent per bed.
     Tenants are tied to bed spaces, so a house can never have fewer bed spaces than tenants living in it. */
  function editHouseSheet(pid, house) {
    const us = state.units.filter((u) => u.propertyId === pid && houseOf(u) === house);
    const taken = us.filter((u) => tenantIn(u)).length;
    openSheet(`${sheetHead(`Edit ${house}`)}
      <form data-form="editHouse" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}"><input type="hidden" name="house" value="${esc(house)}">
        <label class="field"><span class="label">Name of the house</span><input class="input" name="name" required value="${esc(house)}"></label>
        <div class="field"><label class="label" for="beds">Bed spaces</label>
          <div class="due-row"><input class="input due-input num" id="beds" name="beds" type="number" inputmode="numeric" min="${Math.max(1, taken)}" max="40" required value="${us.length}"><span class="due-said">${taken} tenant${taken === 1 ? '' : 's'} live here now</span></div>
          <div class="help">${taken ? `Because ${taken} tenant${taken === 1 ? ' lives' : 's live'} here, this house can't have fewer than ${taken} bed space${taken === 1 ? '' : 's'}. Removing bed spaces only removes empty ones.` : 'Removing bed spaces only removes empty ones.'}</div></div>
        <label class="field"><span class="label">Rent per bed, per term</span><div class="input-group"><span class="prefix">K</span><input class="input" name="rent" type="number" min="1" required value="${us[0] ? rateNow(us[0]).rent : ''}"></div><div class="help">Applies to every bed space in this house.</div></label>
        <button class="btn primary block lg" type="submit">Save house</button>
      </form>`);
    // A changed rent starts on a term, not straight away (earlier terms keep the old rent).
    const btn = sheetRoot.querySelector('form[data-form="editHouse"] button[type=submit]');
    if (btn) btn.insertAdjacentHTML('beforebegin', `<label class="field"><span class="label">If the rent changes, it starts</span>${startSelect(true)}</label>`);
  }

  // "Starting from" choices for a rent change.
  function startSelect(term) {
    const opts = LH.startChoices(term, T());
    const pick = (opts.find((o) => !o.past) || opts[0]).value;
    return `<select class="input" name="from" data-input="rentPreview">${opts.map((o) => `<option value="${o.value}" ${o.value === pick ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  }
  const unitWord = (p, n) => (p.kind === 'boarding' ? (n === 1 ? 'bed space' : 'bed spaces') : p.kind === 'shops' ? (n === 1 ? 'shop' : 'shops') : n === 1 ? 'house or flat' : 'houses and flats');

  /* Edit a property: its name and area, and a rent change for all its units at once
     (a raise by an amount or a percentage, or one new rent), starting on a chosen day. */
  function editPropertySheet(pid) {
    const p = byId(state.properties, pid); if (!p) return;
    const units = state.units.filter((u) => u.propertyId === pid);
    const term = p.kind === 'boarding';
    openSheet(`${sheetHead(`Edit ${p.name}`)}
      <form data-form="editProperty" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}">
        <label class="field"><span class="label">Property name</span><input class="input" name="name" required value="${esc(p.name)}"></label>
        <label class="field"><span class="label">Area and town</span><input class="input" name="area" required value="${esc(p.area)}"></label>
        ${units.length ? `<fieldset class="field rent-change"><legend class="label">Rent for all ${units.length} ${unitWord(p, units.length)}</legend>
          <div class="seg">
            <label><input type="radio" name="mode" value="keep" checked data-input="rentPreview"><span>Keep as it is</span></label>
            <label><input type="radio" name="mode" value="add" data-input="rentPreview"><span>Raise by K</span></label>
            <label><input type="radio" name="mode" value="pct" data-input="rentPreview"><span>Raise by %</span></label>
            <label><input type="radio" name="mode" value="set" data-input="rentPreview"><span>New rent</span></label>
          </div>
          <div id="rent-fields" hidden>
            <label class="field mt-s"><span class="label" id="rent-val-label">How much more?</span><div class="input-group"><span class="prefix" id="rent-val-prefix">K</span><input class="input" name="val" type="number" inputmode="decimal" step="any" data-input="rentPreview"></div></label>
          </div>
          <label class="field mt-s"><span class="label">Service charge for all <span class="faint" style="font-weight:400">(leave empty to keep)</span></span><div class="input-group"><span class="prefix">K</span><input class="input" name="service" type="number" inputmode="decimal" min="0" placeholder="Keep as it is" data-input="rentPreview"></div></label>
          <label class="field"><span class="label">Starting from</span>${startSelect(term)}<div class="help">Earlier ${term ? 'terms' : 'months'} keep the old rent, so nobody's past balance changes.</div></label>
          <div class="rent-preview" id="rent-preview" aria-live="polite"></div>
          <button type="button" class="link-btn" data-action="editRents" data-id="${esc(pid)}">Change rents one by one instead</button>
        </fieldset>` : ''}
        <button class="btn primary block lg mt" type="submit">Save changes</button>
      </form>`);
  }

  // The new rent and service charge for one unit under the chosen change (null: no change).
  function plannedRate(u, f) {
    const from = f.get('from'), mode = f.get('mode') || 'keep', val = Number(f.get('val'));
    const cur = LH.rateAt(u, LH.addDays(parse(from), -1));
    let rent = cur.rent;
    if (mode === 'add') rent = cur.rent + val;
    else if (mode === 'pct') rent = cur.rent * (1 + val / 100);
    else if (mode === 'set') rent = val;
    rent = Math.round(rent);
    const sv = String(f.get('service') || '').trim();
    const service = sv === '' ? cur.service : Math.round(Number(sv));
    return { cur, rent, service };
  }
  function rentChangeProblem(f) {
    const mode = f.get('mode') || 'keep', val = Number(f.get('val')), sv = String(f.get('service') || '').trim();
    if (mode !== 'keep' && !(String(f.get('val') || '').trim() !== '' && isFinite(val))) return 'Enter the amount';
    if (mode === 'add' && !(val > 0)) return 'Enter how much more, in kwacha';
    if (mode === 'pct' && !(val > 0 && val <= 100)) return 'Enter a percentage from 1 to 100';
    if (mode === 'set' && !(val > 0)) return 'Enter the new rent';
    if (sv !== '' && !(Number(sv) >= 0)) return 'Check the service charge';
    return '';
  }

  /* Change each unit's name, rent and service charge separately, from one starting day. */
  function editRentsSheet(pid) {
    const p = byId(state.properties, pid); if (!p) return;
    const units = state.units.filter((u) => u.propertyId === pid);
    const term = p.kind === 'boarding';
    const from = LH.startChoices(term, T()).find((o) => !o.past) || LH.startChoices(term, T())[0];
    openSheet(`${sheetHead(`Rents at ${p.name}`)}
      <form data-form="editRents" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}">
        <label class="field"><span class="label">New rents start</span>${startSelect(term)}<div class="help">Earlier ${term ? 'terms' : 'months'} keep the old rent.</div></label>
        <div class="unit-edit-head"><span>Name</span><span>Rent / ${term ? 'term' : 'month'}</span><span>Service</span></div>
        <div class="unit-edit-list">${units.map((u) => { const r = LH.rateAt(u, from.value); const t = tenantIn(u); return `<div class="unit-edit">
          <label><span class="sr">Name</span><input class="input" name="label_${esc(u.id)}" value="${esc(u.label)}" required>${t ? `<span class="unit-who">${esc(t.name)}</span>` : '<span class="unit-who">Empty</span>'}</label>
          <label><span class="sr">Rent for ${esc(u.label)}</span><input class="input num" name="rent_${esc(u.id)}" type="number" inputmode="decimal" min="1" value="${r.rent}" required></label>
          <label><span class="sr">Service charge for ${esc(u.label)}</span><input class="input num" name="svc_${esc(u.id)}" type="number" inputmode="decimal" min="0" value="${r.service}"></label>
        </div>`; }).join('')}</div>
        <button class="btn primary block lg mt" type="submit">Save rents</button>
      </form>`);
  }

  /* After a rent rise, offer to tell the tenants it affects, with a notice already filled in. */
  function afterRentChange(p, changed, from) {
    const raised = changed.filter((c) => c.rent > c.cur.rent && tenantIn(c.u));
    if (!raised.length) return;
    const ids = raised.map((c) => tenantIn(c.u).id);
    const same = raised.every((c) => c.cur.rent === raised[0].cur.rent && c.rent === raised[0].rent);
    openSheet(`${sheetHead('Rent updated')}
      <p class="muted">${raised.length} tenant${raised.length === 1 ? '' : 's'} will pay more from ${fmtDate(parse(from))}. Let ${raised.length === 1 ? 'them' : 'them'} know with a notice?</p>
      <div class="list mt">${raised.slice(0, 6).map((c) => `<div class="row static"><span class="avatar">${initials(tenantIn(c.u).name)}</span><div class="grow"><div class="title">${esc(tenantIn(c.u).name)}</div><div class="meta">${esc(c.u.label)} · ${money(c.cur.rent)} → <strong>${money(c.rent)}</strong></div></div></div>`).join('')}${raised.length > 6 ? `<div class="small muted" style="padding:8px 14px">and ${raised.length - 6} more</div>` : ''}</div>
      <button class="btn primary block lg mt" data-action="rentNotice" data-ids="${esc(ids.join(','))}" data-from="${from}" data-old="${same ? raised[0].cur.rent : ''}" data-new="${same ? raised[0].rent : ''}">${icon('send', 'sm')}Write a rent change notice</button>
      <button class="btn ghost block mt-s" data-action="closeSheet">Not now</button>`);
  }

  function addUnitSheet(pid) {
    const p = byId(state.properties, pid);
    if (p.kind === 'boarding') {
      const houses = [...new Set(state.units.filter((u) => u.propertyId === pid).map(houseOf))];
      const anyUnit = state.units.find((u) => u.propertyId === pid);
      const rent = anyUnit ? rateNow(anyUnit).rent : '';
      return openSheet(`${sheetHead(`Add bed spaces to ${p.name}`)}
        <form data-form="addBeds" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}">
          <label class="field"><span class="label">Which house?</span><select class="input" name="house" data-input="pickHouse">
            ${houses.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('')}<option value="__new">A new house…</option></select></label>
          <label class="field" id="new-house" ${houses.length ? 'hidden' : ''}><span class="label">Name of the new house</span><input class="input" name="newHouse" placeholder="e.g. House ${houses.length + 1}" value="House ${houses.length + 1}"></label>
          <div class="btn-row">
            <label class="field" style="flex:1"><span class="label">How many bed spaces?</span><input class="input" name="beds" type="number" inputmode="numeric" min="1" max="40" value="1" required></label>
            <label class="field" style="flex:1"><span class="label">Rent per bed, per term</span><div class="input-group"><span class="prefix">K</span><input class="input" name="rent" type="number" min="1" value="${rent}" required></div></label>
          </div>
          <button class="btn primary block lg" type="submit">Add bed spaces</button>
        </form>`);
    }
    const shop = p.kind === 'shops';
    const next = state.units.filter((u) => u.propertyId === pid).length + 1;
    openSheet(`${sheetHead(shop ? `Add a shop to ${p.name}` : `Add a house or flat to ${p.name}`)}
      <form data-form="addUnit" autocomplete="off"><input type="hidden" name="pid" value="${esc(pid)}">
        <label class="field"><span class="label">Name or number</span><input class="input" name="label" required placeholder="${shop ? `e.g. Shop ${next}` : 'e.g. Flat 7 or House 3'}" autofocus></label>
        <div class="btn-row">
          <label class="field" style="flex:1"><span class="label">Rent</span><div class="input-group"><span class="prefix">K</span><input class="input" name="rent" type="number" min="1" required></div></label>
          <label class="field" style="flex:1"><span class="label">Charged per</span><select class="input" name="period"><option value="month" selected>Month</option><option value="term">Term</option></select></label>
        </div>
        <label class="field"><span class="label">Service charge <span class="faint" style="font-weight:400">(optional)</span></span><div class="input-group"><span class="prefix">K</span><input class="input" name="service" type="number" min="0" value="0"></div></label>
        <button class="btn primary block lg" type="submit">Add</button>
      </form>`);
  }

  function inviteCaretakerSheet() {
    openSheet(`${sheetHead('Invite a caretaker')}
      <form data-form="inviteCaretaker" autocomplete="off">
        <label class="field"><span class="label">Name</span><input class="input" name="name" required autofocus></label>
        <label class="field"><span class="label">Phone number</span><div class="input-group"><span class="prefix">+260</span><input class="input" name="phone" type="tel" inputmode="tel" required placeholder="97 123 4567"></div></label>
        <div class="field"><span class="label">Properties they look after</span><div class="stack">${liveProps().map((p) => `<label class="check"><input type="checkbox" name="props" value="${esc(p.id)}"><span>${esc(p.name)}</span></label>`).join('')}</div></div>
        <button class="btn primary block lg" type="submit">Add caretaker</button>
      </form>`);
  }

  /* Tenant pay flow: detect network → send prompt → approve on phone → confirmed */
  // Signed-in tenant: the same page their reminder link opens, where the MTN or Airtel message is pasted.
  const canPastePay = (t) => !!(session.member && t && t.payCode && window.LHSync && window.LHSync.getPayLink);
  function paySheet() {
    const t = myTenant(), a = acct(t);
    if (session.member) {
      // Paying inside the app needs the MTN MoMo / Airtel Money payment systems (not connected yet),
      // so a tenant pays the usual way; the landlord's Android app records it from the MoMo message.
      const L0 = state.landlord, to = payTo(L0), amt0 = a.balance > 0 ? a.balance : a.per;
      return openSheet(`${sheetHead('Pay rent')}
        <div class="card pad" style="background:var(--surface-2)">
          <div class="small muted">Send</div><div style="font:680 28px/1.2 var(--font-display)" class="num">${money(amt0)}</div>
          <div class="small muted mt-s">to ${esc(L0.business || L0.name)}</div><div style="font-weight:650;font-size:18px" class="num">${LH.prettyPhone(to)}</div>
          ${LH.network(to) ? `<span class="net ${LH.network(to)}" style="margin-top:6px;display:inline-block">${LH.wallet(LH.network(to))}</span>` : ''}
        </div>
        <ol class="prose small mt" style="padding-left:20px;margin-bottom:0">
          <li>Dial <strong>*303#</strong> for MTN MoMo or <strong>*778#</strong> for Airtel Money.</li>
          <li>Choose Send Money and send it to <strong class="num">${LH.prettyPhone(to)}</strong>.</li>
          <li>Pay from <strong class="num">${LH.prettyPhone(t.phone)}</strong> so it's matched to you. Your receipt appears here once ${esc(first(L0.name))} has it.</li>
        </ol>
        ${canPastePay(t) ? `<a class="btn primary block lg mt" href="#/pay/${esc(t.payCode)}" data-action="closeSheet">I've paid: paste the message</a>
        <button class="btn ghost block mt-s" data-action="manualPay">Paid another way</button>`
          : `<button class="btn primary block lg mt" data-action="manualPay">I've paid: tell ${esc(first(L0.name))}</button>`}
        <p class="small faint mt">Part payments are fine. Anything extra is taken off your next rent.</p>`);
    }
    const net = LH.network(t.phone);
    const amt = a.balance > 0 ? a.balance : a.per;
    if (net === 'Zamtel' || !net) return manualPaySheet(amt);
    openSheet(`${sheetHead('Pay rent')}
      <form data-form="pay">
        <label class="field"><span class="label">Amount</span><div class="input-group"><span class="prefix">K</span><input class="input big" name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="${amt}" required></div>
          ${a.balance > 0 ? `<div class="help">You can pay part now and the rest later.</div>` : `<div class="help">Paying ahead is fine — it's taken off your next rent.</div>`}</label>
        <div class="card pad" style="background:var(--surface-2);display:flex;align-items:center;gap:12px">
          <span class="tile">${icon('wallet')}</span><div class="grow"><div style="font-weight:600">${LH.wallet(net)}</div><div class="small muted">${LH.prettyPhone(t.phone)}</div></div><span class="net ${net}">${net}</span>
        </div>
        <dl class="kv mt"><dt>Fee</dt><dd>K0</dd></dl>
        <div class="banner warn">${icon('info', 'sm')}<span><strong>Demo only.</strong> No money moves and no request is sent to your phone.</span></div>
        <button class="btn primary block lg mt" type="submit">Try a demo payment</button>
        <button class="btn ghost block mt-s" type="button" data-action="manualPay">I paid ${esc(first(state.landlord.name))} another way</button>
      </form>`);
  }
  function manualPaySheet(amt) {
    const t = myTenant(), net = LH.network(t.phone);
    const html = `${sheetHead('Tell us you paid')}
      ${net === 'Zamtel' ? `<div class="banner" style="margin:0 0 16px">${icon('info', 'sm')}<span>Zamtel Kwacha can't be paid inside the app yet. Send the money to ${esc(state.landlord.name)} on <strong>${LH.prettyPhone(state.landlord.phone)}</strong>, then fill this in.</span></div>` : ''}
      <form data-form="manualPay">
        <label class="field"><span class="label">Amount you sent</span><div class="input-group"><span class="prefix">K</span><input class="input big" name="amount" type="number" inputmode="decimal" min="1" step="0.01" value="${amt || ''}" required></div></label>
        <div class="field"><span class="label">How</span><div class="seg">${['Zamtel Kwacha', 'MTN MoMo', 'Airtel Money', 'Cash', 'Bank transfer'].map((m) => `<label><input type="radio" name="method" value="${m}" ${(net === 'Zamtel' ? m === 'Zamtel Kwacha' : m === 'Cash') ? 'checked' : ''}><span>${m}</span></label>`).join('')}</div></div>
        <label class="field"><span class="label">Transaction reference <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="ref" maxlength="60" placeholder="From your confirmation SMS"></label>
        <label class="field"><span class="label">Note <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="note" maxlength="300" placeholder="e.g. Balance on Friday"></label>
        <button class="btn primary block lg" type="submit">Send to ${esc(first(state.landlord.name))} to confirm</button>
      </form>`;
    sheetRoot.classList.contains('open') ? setSheet(html) : openSheet(html);
  }

  function switchRoleSheet() {
    const ten = byId(state.tenants, 'T2') || activeTenants()[0];
    const care = state.caretakers[0];
    openSheet(`${sheetHead('View the app as…')}
      <div class="list">
        <button class="row" data-action="asRole" data-role="landlord"><span class="avatar">${initials(state.landlord.name)}</span><div class="grow"><div class="title">${esc(state.landlord.name)}</div><div class="meta">Landlord — everything</div></div>${session && session.role === 'landlord' ? '<span class="pill accent">Current</span>' : icon('chev', 'chev')}</button>
        ${ten ? `<button class="row" data-action="asRole" data-role="tenant" data-id="${esc(ten.id)}"><span class="avatar">${initials(ten.name)}</span><div class="grow"><div class="title">${esc(ten.name)}</div><div class="meta">Tenant — ${esc(where(ten))}</div></div>${session && session.role === 'tenant' ? '<span class="pill accent">Current</span>' : icon('chev', 'chev')}</button>` : ''}
        ${care ? `<button class="row" data-action="asRole" data-role="caretaker" data-id="${esc(care.id)}"><span class="avatar">${initials(care.name)}</span><div class="grow"><div class="title">${esc(care.name)}</div><div class="meta">Caretaker — records cash</div></div>${session && session.role === 'caretaker' ? '<span class="pill accent">Current</span>' : icon('chev', 'chev')}</button>` : ''}
      </div>`);
  }

  function privacySheet() {
    openSheet(`${sheetHead('Privacy notice')}
      <div class="prose small">Landlord Hub keeps only what is needed to manage rent.

<strong>What we collect</strong>
• Landlords: name, phone, optional email, the mobile money number rent is paid to, and an optional business name.
• Tenants: name, phone and house or room, added by your landlord.
• Caretakers: name and phone.
• Payment records and receipts.

• A payment message (SMS) that a tenant chooses to send their landlord from a rent reminder link.

We never ask for an NRC, passport, TPIN or any other ID number.

<strong>Payment messages on the landlord's Android phone</strong>
If a landlord allows SMS, then when they tap Check on a payment, Landlord Hub looks for "money received" messages from MTN MoMo, Airtel Money and Zamtel near that date and shows the ones that fit. This happens on the phone. Personal messages are not read, and messages are not uploaded. When the landlord confirms a payment, only its transaction ID and time are kept with it. SMS can be switched off at any time in the phone's settings.

<strong>How we protect it</strong>
Your records are kept on your phone. When online sync is switched on, they are also stored with Google Firebase in Johannesburg, South Africa. Each person only sees what their role allows, and every change is logged.

<strong>Your rights</strong>
You can view, download or delete your data at any time from Account & privacy. If a data breach happens we report it to the Data Protection Commissioner within 24 hours.

We never sell your data or use it for adverts.</div>
      <div class="small faint mt">Draft wording — to be reviewed by a Zambian lawyer before launch.</div>`);
  }

  /* =====================================================================
     LOGIN — phone + one-time code, then a PIN for this phone
     ===================================================================== */
  function loginView() {
    const s = ui.login;
    const brand = `<div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>`;
    if (s.step === 'otp') {
      return `<div class="auth"><div class="auth-box">${brand}
        ${s.cloud
          ? `<h1>Enter your code</h1><p class="lede">We sent a 6-digit code by SMS to <strong>+260 ${esc(LH.prettyPhone(s.phone).slice(1))}</strong>. It can take a minute to arrive.</p>`
          : `<h1>Enter your code</h1><p class="lede">In the live app, a 6-digit code is sent by SMS to <strong>+260 ${esc(LH.prettyPhone(s.phone).slice(1))}</strong>.</p>
        <div class="banner warn" style="margin:0 0 18px">${icon('info', 'sm')}<span><strong>Demo mode: no SMS is sent.</strong> Use this code: <strong class="num" style="letter-spacing:.12em">${esc(s.code)}</strong></span></div>`}
        <form data-form="otp">
          <label class="field"><span class="sr">One-time code</span><input class="input otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus placeholder="••••••"></label>
          <label class="check" style="margin:4px 0 18px"><input type="checkbox" name="consent" required><span class="small">I agree to Landlord Hub keeping my name, phone and rent records to manage my tenancy, as set out in the <a href="#" data-action="showPrivacy">privacy notice</a>.</span></label>
          <button class="btn primary block lg" type="submit"${s.busy ? ' disabled' : ''}>${s.busy ? '<span class="spin" aria-hidden="true"></span>Checking…' : 'Continue'}</button>
          <button class="btn ghost block mt-s" type="button" data-action="loginBack">Use a different number</button>
        </form></div></div>`;
    }
    if (s.step === 'pin') {
      return `<div class="auth"><div class="auth-box">${brand}
        <h1>Set a PIN for this phone</h1><p class="lede">The app asks for it each time it opens, so nobody else using this phone can see your records.</p>
        <form data-form="pin">
          ${pinFields()}
          <button class="btn primary block lg" type="submit">Save PIN</button>
          <button class="btn ghost block mt-s" type="button" data-action="skipPin">Not now</button>
        </form></div></div>`;
    }
    return `<div class="auth"><div class="auth-box">${brand}
      ${/[?&]invited=1/.test(location.search)
        ? `<h1>Welcome</h1><p class="lede">Your landlord has added you to Landlord Hub. Sign in with the phone number they have for you to see your rent, receipts and notices.</p>`
        : `<h1>Rent, sorted.</h1>
      <p class="lede">Track every house, tenant and kwacha, with a receipt for every payment.</p>`}
      <form data-form="phone">
        <label class="field"><span class="label">Your phone number</span><div class="input-group"><span class="prefix">+260</span><input class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="96 123 4567" value="${esc(s.phone ? LH.cleanPhone(s.phone).slice(1) : '')}"></div></label>
        <button class="btn primary block lg" type="submit"${s.busy ? ' disabled' : ''}>${s.busy ? '<span class="spin" aria-hidden="true"></span>Sending your code…' : 'Send me a code'}</button>
        ${s.busy ? '<p class="small muted mt-s" role="status">Google may ask you to pick some pictures to check you\'re not a robot. Finish that and tap <strong>Verify</strong>, and your code will be sent.</p>' : ''}
      </form>
      <div class="divider">or explore the demo as</div>
      <div class="demo-roles">
        <button class="btn" data-action="asRole" data-role="landlord">${icon('building')}Landlord</button>
        <button class="btn" data-action="asRole" data-role="tenant" data-id="T2">${icon('user')}Tenant</button>
        <button class="btn" data-action="asRole" data-role="caretaker" data-id="C1">${icon('key')}Caretaker</button>
      </div>
      <p class="small faint" style="margin-top:28px;text-align:center">Made in Zambia · Works offline</p>
    </div></div>`;
  }

  /* =====================================================================
     ACTIONS
     ===================================================================== */
  const actions = {
    closeSheet: () => closeSheet(),
    notifications: () => notificationsSheet(),
    addDeduction: () => deductionSheet(),
    removeDeduction: (d) => {
      const x = byId(state.deductions, d.id);
      if (!x) return;
      state.deductions = state.deductions.filter((v) => v.id !== d.id);
      save(); render();
      toast(`${money(x.amount)} deduction removed`, () => { state.deductions.push(x); save(); render(); toast('Deduction put back'); });
    },
    theme: (d) => {
      const v = ['dark', 'system'].includes(d.v) ? d.v : 'light';
      try { v === 'light' ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, v); } catch (e) {}
      applyTheme(v); render();
      toast(v === 'dark' ? 'Dark look on' : v === 'light' ? 'Light look on' : "Following your phone's light or dark setting");
    },
    textSize: (d) => {
      try { localStorage.setItem(TS_KEY, d.v); } catch (e) {}
      applyTextSize(d.v); render();
      toast(`Text size: ${(TEXT_SIZES.find(([v]) => v === d.v) || [, ''])[1]}`);
    },
    undo: () => { const f = undoFn; undoFn = null; toastEl.classList.remove('show'); if (f) f(); },
    quickAmount: (d, el) => {
      const form = el.closest('form'), amt = form.querySelector('[name=amount]');
      amt.value = d.v;
      form.querySelectorAll('.quick .chip').forEach((c) => c.classList.toggle('active', c === el));
      document.getElementById('pay-help').textContent = payHelp(byId(state.tenants, form.querySelector('[name=tenant]').value), d.v);
    },
    // Shortcuts: glide down to a section on the home screen.
    jump: (d) => {
      const el = document.getElementById(d.to);
      if (!el) return;
      el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    },
    recordPayment: (d) => { if (session.role !== 'landlord') return recordPaymentSheet(d.id); startHelper('payment', d.id && byId(state.tenants, d.id) ? { tenant: d.id } : {}); },
    receipt: (d) => receiptSheet(d.id),
    checkReceipt: () => checkReceiptSheet(),
    remind: (d) => remindSheet([d.id]),
    remindAll: () => remindSheet(lateTenants().map((t) => t.id)),
    remindPick: () => remindPickSheet(),
    remindQuick: (d, el) => {
      const form = el.closest('form'), g = remindGroups();
      const ids = new Set((d.set === 'late' ? g.late : d.set === 'owing' ? g.owing : d.set === 'all' ? g.all : []).map((t) => t.id));
      form.querySelectorAll('input[name=to]').forEach((b) => { b.checked = ids.has(b.value); });
      syncRemindPicks(form);
    },
    tenantFilter: (d) => { ui.tenantFilter = d.f; render(); },
    addPropBack: (d, el) => {
      const form = el.closest('form'); if (!form) return;
      delete form.dataset.step;
      form.querySelector('#add-fields').hidden = false;
      form.querySelector('#add-review').hidden = true;
      form.querySelector('#add-submit').textContent = 'Check and add';
      el.hidden = true;
      if (form.dataset.form === 'addRooms') roomRows(form);
    },
    editProperty: (d) => editPropertySheet(d.id),
    addRooms: (d) => roomsSheet(d.id),
    roomEveryPick: (d, el) => {
      const form = el.closest('form'); form.every.value = d.v; inputs.roomEvery(form.every);
    },
    editRoom: (d) => editRoomSheet(d.id),
    deleteRoom: (d) => {
      const room = (state.rooms || []).find((r) => r.id === d.id); if (!room) return;
      const us = unitsIn(room);
      if (us.some((u) => tenantIn(u)) || (state.tenancies || []).some((tn) => us.some((u) => u.id === tn.unitId))) return toast('Someone has rented this room, so it is kept for their history');
      state.units = state.units.filter((u) => u.roomId !== room.id);
      state.rooms = state.rooms.filter((r) => r.id !== room.id);
      log(`Deleted ${room.name}`); save(); closeSheet(); render(); toast(`${room.name} deleted`);
    },
    editRents: (d) => editRentsSheet(d.id),
    rentNotice: (d) => newNoticeSheet({ tpl: 'increase', audience: d.ids.split(','), fills: { '[date]': LH.fmtFormal(parse(d.from)), '[current rent]': d.old ? money(Number(d.old)) : '', '[new rent]': d.new ? money(Number(d.new)) : '' } }),
    propFilter: (d) => {
      ui.propFilter = d.f; render();
      // Keep the chosen chip in view; the row starts scrolled back to "All" after redrawing.
      const chip = document.querySelector('[data-action="propFilter"].active');
      if (chip) chip.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    },
    deleteProperty: (d) => {
      const p = byId(state.properties, d.id); if (!p) return;
      const units = state.units.filter((u) => u.propertyId === p.id);
      const living = units.map(tenantIn).filter(Boolean);
      if (living.length) {
        return openSheet(`${sheetHead(`Can't delete ${p.name} yet`)}
          <p class="muted">${living.length} tenant${living.length === 1 ? ' still rents' : 's still rent'} here. End their tenancy first, so their rent records stay correct.</p>
          <div class="list mt">${living.map((t) => tenantRow(t)).join('')}</div>
          <button class="btn block mt" data-action="closeSheet">OK</button>`);
      }
      const past = [...state.tenants, ...(state.tenancies || [])].some((t) => units.some((u) => u.id === t.unitId));
      openSheet(`${sheetHead(`Delete ${p.name}?`)}
        <p class="muted">${units.length} ${p.kind === 'boarding' ? 'bed space' : p.kind === 'shops' ? 'shop' : 'house or flat'}${units.length === 1 ? '' : 's'} will be removed from your properties.${past ? ' Rent records of past tenants are kept, so your reports and ZRA totals don’t change.' : ''}</p>
        <div class="btn-row mt"><button class="btn" data-action="closeSheet">Cancel</button><button class="btn danger" data-action="confirmDeleteProperty" data-id="${esc(p.id)}">Delete</button></div>`);
    },
    confirmDeleteProperty: (d) => {
      const p = byId(state.properties, d.id); if (!p) return;
      const units = state.units.filter((u) => u.propertyId === p.id);
      if (units.some((u) => tenantIn(u))) return toast('Someone still rents here. End their tenancy first.');
      // Keep a copy so Undo can put everything back exactly as it was.
      const before = JSON.stringify({ properties: state.properties, units: state.units, rooms: state.rooms || [], caretakers: state.caretakers });
      const past = [...state.tenants, ...(state.tenancies || [])].some((t) => units.some((u) => u.id === t.unitId));
      if (past) p.deleted = iso(T());
      else {
        state.properties = state.properties.filter((x) => x.id !== p.id);
        state.units = state.units.filter((u) => u.propertyId !== p.id);
        state.rooms = (state.rooms || []).filter((x) => x.propertyId !== p.id);
      }
      state.caretakers.forEach((c) => { c.propertyIds = c.propertyIds.filter((id) => id !== p.id); });
      log(`Deleted ${p.name}`);
      save(); closeSheet(); go('properties');
      toast(`${p.name} deleted`, () => {
        const b = JSON.parse(before);
        state.properties = b.properties; state.units = b.units; state.rooms = b.rooms; state.caretakers = b.caretakers;
        log(`Undid deleting ${p.name}`);
        save(); render(); toast(`${p.name} is back`);
      });
    },
    addTenant: (d) => { if (session.role !== 'landlord') return addTenantSheet(d.unit); const u = d.unit && byId(state.units, d.unit); startHelper('tenant', u && !tenantIn(u) ? { property: u.propertyId, space: u.id } : {}); },
    bringBack: (d) => {
      const t = byId(state.tenants, d.id); if (!t) return;
      tenantFormSheet(null, null);
      const f = sheetRoot.querySelector('form[data-form="addTenant"]'); if (!f) return;
      const r = f.querySelector('input[name=who][value=returning]'); r.checked = true; inputs.whoMoves(r);
      f.returning.value = t.id;
    },
    addProperty: () => (session.role === 'landlord' ? startHelper('property') : addPropertySheet()),
    addUnit: (d) => addUnitSheet(d.id),
    inviteCaretaker: () => inviteCaretakerSheet(),
    newNotice: () => newNoticeSheet(),
    noticeTo: (d) => newNoticeSheet({ tpl: 'late', tenant: d.id }),
    // Changing the template keeps whoever is already ticked.
    pickTemplate: (d) => { const ids = [...sheetRoot.querySelectorAll('input[name=to]:checked')].map((b) => b.value); newNoticeSheet({ tpl: d.tpl, tenant: d.tenant || null, audience: ids }); },
    // Opens or closes the "Send to" drop-down.
    togglePicks: (d, el) => {
      const box = el.closest('.recipients'), open = !box.classList.contains('open');
      box.classList.toggle('open', open);
      box.querySelector('.pick-toggle').setAttribute('aria-expanded', open);
      if (!open) box.querySelector('.pick-toggle').focus({ preventScroll: true });
    },
    // Ticks everyone in one building (on top of anyone already ticked).
    pickProperty: (d, el) => {
      const form = el.closest('form');
      form.querySelectorAll('input[name=to]').forEach((b) => { const t = byId(state.tenants, b.value); if (t && unitOf(t).propertyId === d.id) b.checked = true; });
      syncPicks(form);
    },
    viewNotice: (d) => {
      const n = byId(state.notices, d.id); if (!n) return;
      const tenantSide = session.role === 'tenant';
      if (tenantSide && n.at && logDelivery('notice', n.id, myTenant(), 'app', 'opened', `dl-${n.id}-${session.id}-o`)) save();
      const replies = messages().filter((m) => m.about === n.id && (!tenantSide || m.tenantId === session.id)).sort((a, b) => a.at - b.at);
      const fromTenants = replies.filter((m) => m.from === 'tenant').length;
      const repliesHTML = replies.length && session.role !== 'caretaker'
        ? `<div class="section-head" style="margin-top:20px"><h2>${tenantSide ? 'Your replies' : `Replies (${fromTenants})`}</h2></div><div class="thread">${replies.map((m) => bubble(m, tenantSide ? 'tenant' : 'landlord', !tenantSide)).join('')}</div>`
        : '';
      openSheet(`${sheetHead(n.title)}<div class="small muted" style="margin:-8px 0 14px">${fmtDate(parse(n.date))}${session.role === 'landlord' ? ' · ' + esc(audienceName(n.audience)) + ' · ' + n.channels.map(channelName).join(', ') : ' · from ' + esc(state.landlord.name)}</div><div class="prose">${linkText(n.body)}</div>${sealLine('notice', n)}${repliesHTML}${session.role === 'landlord' ? (() => { const who = [...new Set([...deliveries().filter((x) => x.ref === n.id).map((x) => x.tenantId), ...audienceTenants(n.audience).map((t) => t.id)])].map((id) => byId(state.tenants, id)).filter(Boolean); return `<details class="pay-manual mt" ${who.length <= 3 ? 'open' : ''}><summary>Proof of delivery</summary>${n.at ? who.map((t) => deliveryHTML(n.id, t)).join('') : '<div class="small muted">This notice was written before delivery was logged. Sending it again adds to the log.</div>' + who.filter((t) => deliveries().some((x) => x.ref === n.id && x.tenantId === t.id)).map((t) => deliveryHTML(n.id, t)).join('')}</details>`; })() : ''}${tenantSide ? `<button class="btn primary block mt" data-action="replyNotice" data-id="${esc(n.id)}">${icon('chat', 'sm')}Reply to ${esc(first(state.landlord.name))}</button>` : session.role === 'landlord' ? `<button class="btn block mt" data-action="noticeSend" data-id="${esc(n.id)}">${icon('send', 'sm')}Send by WhatsApp or SMS</button>` : ''}`);
    },
    noticeSend: (d) => noticeSendSheet(d.id),
    payCheck: (d) => payCheckSheet(d.id),
    smsAllow: async (d) => { await window.LHNative.inbox.allow().catch(() => {}); smsFind(d.id, true); },
    smsRetry: (d) => smsFind(d.id),
    smsWide: (d) => smsFind(d.id, false, true),
    checkRent: (d) => rentCheckSheet(d.id),
    smsSettings: () => { window.LHNative.inbox.settings().catch(() => toast('Open Settings, then Apps, then Landlord Hub')); },
    smsNot: (d) => { smsFound = smsFound.filter((_, i) => i !== Number(d.i)); smsShow(d.id); },
    smsConfirm: (d) => {
      let p = smsFor(d.id); const m = smsFound[Number(d.i)]; if (!p || !m) return;
      if (p.draft) {
        // They had reported this payment as well: confirm that one, so it isn't counted twice.
        const told = state.payments.find((x) => x.tenantId === p.tenantId && x.status === 'pending' && Math.abs(x.amount - m.got.amount) < 0.005 && Math.abs(LH.daysBetween(parse(x.date), parse(m.got.date))) <= 3);
        if (!told) return recordFoundSms(p.tenantId, m);
        p = told;
      }
      if (p.status !== 'pending') return;
      if (alreadySms(m.got)) return toast('This message was already used for another payment');
      // Only the ID and the time are kept with the payment; the message itself stays on this phone.
      p.verified = 'sms'; p.smsTxn = m.got.ref || ''; p.smsDate = m.got.time || '';
      if (!p.ref) p.ref = p.smsTxn;
      actions.confirmPending({ id: p.id, sure: '1' });
    },
    retryPay: (d) => { delete payPages[d.code]; render(); },
    payAnother: (d) => { if (payPages[d.code]) payPages[d.code].sent = null; render(); window.scrollTo(0, 0); },
    confirmPending: (d) => {
      const p = byId(state.payments, d.id);
      if (!p || p.status !== 'pending' || session.role !== 'landlord') return; // a second tap never makes a second receipt
      const name = tenantName(p.tenantId), used = p.ref && LH.standing(state.payments).find((x) => x.status === 'confirmed' && refTaken(x, p.ref));
      const twin = used || (!d.sure && LH.standing(state.payments).find((x) => x.status === 'confirmed' && nearSame(x, p, 3)));
      if (twin) {
        return openSheet(`${sheetHead(used ? 'Already recorded' : 'Is this the same payment?')}
          <p class="muted">${used ? `Transaction ID <strong>${esc(p.ref)}</strong> was already used for ${money(twin.amount)} from ${esc(tenantName(twin.tenantId))} on ${fmtDate(parse(twin.date))}. One transaction can only be counted once.` : `You already have ${money(twin.amount)} from ${esc(name)} on ${fmtDate(parse(twin.date))}${twin.ref ? ` (${esc(twin.ref)})` : ''}. If this is the same money, remove this one so it isn't counted twice.`}</p>
          <button class="btn primary block lg mt" data-action="rejectPending" data-same="1" data-id="${esc(p.id)}">${used ? 'Remove this report' : 'Same payment: remove this one'}</button>
          ${used ? '<button class="btn block mt-s" data-action="closeSheet">Cancel</button>' : `<button class="btn block mt-s" data-action="confirmPending" data-sure="1" data-id="${esc(p.id)}">A different payment: confirm it</button>`}`);
      }
      p.status = 'confirmed'; p.receipt = nextReceipt(p.date); p.at = Date.now();
      log(`Confirmed ${money(p.amount)} from ${name}`);
      save(); openSheet(''); paidSheet(p, `${name} · receipt ready`);
    },
    rejectPending: (d) => {
      const p = byId(state.payments, d.id); if (!p || p.status !== 'pending' || session.role !== 'landlord') return;
      p.status = 'rejected';
      const t = byId(state.tenants, p.tenantId) || { name: 'The tenant' };
      log(d.same ? `Removed a repeated report of ${money(p.amount)} from ${t.name}` : `Marked ${money(p.amount)} from ${t.name} as not received`);
      if (sheetRoot.classList.contains('open')) closeSheet();
      save(); render(); toast(d.same ? 'Removed. The payment is counted once.' : `Marked as not received. Let ${first(t.name)} know.`);
    },
    requestStatus: (d) => {
      const r = byId(state.requests, d.id); if (!r) return;
      openSheet(`${sheetHead('Update repair')}<div class="prose small" style="margin-bottom:14px">${esc(r.text)}</div>
        <div class="list">${[['open', 'New'], ['progress', 'In progress'], ['done', 'Done']].map(([k, l]) => `<button class="row" data-action="setRequest" data-id="${esc(r.id)}" data-s="${k}"><div class="grow"><div class="title">${l}</div></div>${r.status === k ? `<span style="color:var(--accent)">${icon('check')}</span>` : ''}</button>`).join('')}</div>
        <div class="small faint mt">${esc(tenantName(r.tenantId))} sees the new status in the app.</div>`);
    },
    setRequest: (d) => {
      const r = byId(state.requests, d.id); r.status = d.s;
      log(`Marked "${r.text.slice(0, 40)}${r.text.length > 40 ? '…' : ''}" as ${({ open: 'new', progress: 'in progress', done: 'done' })[d.s]}`);
      save(); closeSheet(); render(); toast('Repair updated');
    },
    endTenancy: (d) => {
      const t = byId(state.tenants, d.id), a = acct(t);
      openSheet(`${sheetHead(`End ${first(t.name)}'s tenancy?`)}
        <p class="muted" style="margin-bottom:14px">${esc(unitOf(t).label)} will show as vacant. Their payment history and receipts are kept.</p>
        ${a.balance > 0 ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>${esc(first(t.name))} still owes ${money(a.balance)}. Deposit held: ${money(t.deposit || 0)}.</span></div>` : ''}
        <div class="btn-row"><button class="btn" data-action="closeSheet">Cancel</button><button class="btn primary" data-action="confirmEnd" data-id="${esc(t.id)}">End tenancy</button></div>`);
    },
    confirmEnd: (d) => {
      const t = byId(state.tenants, d.id);
      if (!LH.endTenancy(state, t, iso(T()))) t.ended = iso(T()); // records from before tenancies
      log(`Ended tenancy for ${t.name} (${unitOf(t).label})`);
      save(); closeSheet(); go('tenants'); toast(`${unitOf(t).label} is now vacant`);
    },
    toggleMyReminder: (d, el) => { const on = myRemind(); if (!(d.k in on)) return; on[d.k] = el.checked; lsSet(MY_REMIND + session.id, JSON.stringify(on)); scheduleRentNotes(true); render(); toast('Saved on this phone'); },
    myReminderReset: () => { lsSet(MY_REMIND + session.id, null); scheduleRentNotes(true); render(); toast('Back to the usual days'); },
    tenantNotesOn: async () => {
      const N = window.LHNative && window.LHNative.notify; if (!N) return;
      let st = await N.status().catch(() => 'denied');
      if (st !== 'granted') st = await N.allow().catch(() => 'denied');
      noteAllowed = st === 'granted';
      if (!noteAllowed) return toast('Notifications are blocked. Allow them for Landlord Hub in your phone settings, then try again.');
      lsSet(TEN_NOTES, '1'); scheduleRentNotes(true); render(); toast("On. Your phone will remind you before rent is due.");
    },
    tenantNotesOff: () => { lsSet(TEN_NOTES, '0'); scheduleRentNotes(true); render(); toast('Rent reminders are off on this phone'); },
    remindDue: () => remindSheet(remindersDue()),
    toggleReminder: (d, el) => { reminderSettings()[d.k] = el.checked; save(); scheduleRentNotes(true); render(); toast(el.checked ? 'Reminder turned on' : 'Reminder turned off'); },
    rentNotesOn: () => turnOnRentNotes(),
    helper: (d) => startHelper(d.flow),
    hubbot: () => hubbotSheet(),
    // Reminders open the tick-who-gets-one sheet, not a chat: it is quicker to see everyone at once.
    hubbotGo: (d) => { if (d.flow === 'remind') return remindPickSheet(); closeSheet(); setTimeout(() => startHelper(d.flow), 120); },
    helperPick: (d, el) => { const v = helper && helper.choiceValues ? helper.choiceValues[Number(d.i)] : undefined; if (v !== undefined) answerHelper(v, el.querySelector('span') ? el.querySelector('span').textContent : undefined); },
    helperSkip: () => answerHelper(''),
    helperListen: () => (helper && helper.listening ? window.LHNative.voice.stop() : helperListen()),
    helperBack: () => helperBack(),
    helperChange: (d) => helperChange(d.k),
    helperSave: () => saveHelper(),
    helperAfter: (d) => { const x = helper && helper.after[Number(d.i)]; if (x && x.run) x.run(); },
    helperClose: () => go('home'),
    helperForm: () => { const H = helper && HELPERS[helper.id]; if (H && H.form) H.form(helper.preset); },
    rentNotesOff: () => { lsSet(RENT_NOTES, null); scheduleRentNotes(true); render(); toast('Rent reminders are off on this phone'); },
    exportCsv: () => {
      const y = String(T().getFullYear());
      // Text that a spreadsheet would run as a formula gets a ' in front, so it stays plain text.
      const cell = (c) => `"${(typeof c === 'string' && /^[=+\-@\t\r]/.test(c) ? "'" + c : String(c ?? '')).replace(/"/g, '""')}"`;
      const rows = [['Receipt', 'Date', 'Tenant', 'House or room', 'Property', 'Amount (K)', 'Method', 'Reference', 'Recorded by', 'Note']];
      state.payments.filter((p) => p.status === 'confirmed' && p.date.startsWith(y)).sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((p) => {
        const u = placeOfPayment(p);
        rows.push([p.receipt, p.date, tenantName(p.tenantId), u.label, propOf(u).name, p.amount, p.method, p.ref || '', p.by === 'tenant' ? 'In app' : p.byName || '', p.kind === 'correction' ? `Correction: ${p.reason || ''}` : LH.correctionOf(state, p.id) ? 'Corrected' : '']);
      });
      download(`landlord-hub-payments-${y}.csv`, rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv');
      toast('Payments downloaded');
    },
    exportMine: () => {
      const w = me();
      const data = session.role === 'tenant'
        ? { you: w, unit: unitOf(w), payments: state.payments.filter((p) => p.tenantId === w.id), requests: state.requests.filter((r) => r.tenantId === w.id), notices: myNotices(w) }
        : session.role === 'caretaker' ? { you: w, recorded: state.payments.filter((p) => p.byName === w.name) } : state;
      download('landlord-hub-my-data.json', JSON.stringify(data, null, 2), 'application/json');
      toast('Your data has been downloaded');
    },
    deleteMe: () => {
      if (session.uid && (session.member || cloudPref().uid === session.uid)) {
        return openSheet(`${sheetHead('Delete your account?')}<p class="muted">${session.member ? `Your rent records are kept by ${esc(first(state.landlord.name))}. Ask ${esc(first(state.landlord.name))} to remove your details. You can download a copy first, then log out to remove them from this phone.` : 'Online accounts can\'t be deleted from inside the app yet, so nothing has been removed. Download your data first. Logging out removes the records from this phone; the online copy stays.'}</p>
          <div class="btn-row mt"><button class="btn" data-action="exportMine">Download my data</button><button class="btn" data-action="logout">Log out</button></div>`);
      }
      openSheet(`${sheetHead('Delete your account?')}<p class="muted">This erases every property, tenant, payment and receipt on this phone and logs you out. It can't be undone. Download your data first if you may need it.</p>
        <div class="btn-row mt"><button class="btn" data-action="closeSheet">Cancel</button><button class="btn danger" data-action="confirmReset">Delete</button></div>`);
    },
    showPrivacy: () => privacySheet(),
    switchRole: () => switchRoleSheet(),
    asRole: (d) => {
      if (session && session.uid) return; // the demo never opens over a signed-in account
      session = { role: d.role, id: d.role === 'landlord' ? 'L1' : d.id };
      saveSession(); closeSheet(); lastRoute = ''; location.hash = '#/home'; render();
    },
    resetDemo: () => {
      openSheet(`${sheetHead('Reset demo data?')}<p class="muted">Everything you've added in this demo will be replaced with the sample properties and tenants.</p>
        <div class="btn-row mt"><button class="btn" data-action="closeSheet">Cancel</button><button class="btn primary" data-action="confirmReset" data-keep="1">Reset</button></div>`);
    },
    confirmReset: (d) => {
      if (session && session.uid && (session.member || cloudPref().uid === session.uid)) return; // never over online records
      if (!d.keep) { clearPin(); if (session && session.uid && window.LHCloud && window.LHCloud.ready) window.LHCloud.signOut(); }
      state = LH.seed(T()); clearFiles(); save();
      if (!d.keep) { session = null; saveSession(); ui.login = { step: 'phone', phone: '' }; }
      closeSheet(); render(); toast(d.keep ? 'Demo data reset' : 'Erased from this phone');
    },
    pickMembership: (d) => {
      const { uid, ph } = window.__lhPick || {};
      if (!uid) return;
      if (d.i === 'landlord') {
        session = { role: 'landlord', id: 'L1', uid, phone: ph }; saveSession(); location.hash = '#/home'; render();
        if (cloudPref().uid === uid) startSync(); else setTimeout(() => cloudSetupSheet(true), 600);
        return;
      }
      openMembership(window.__lhChoices[Number(d.i)], uid, ph);
    },
    cloudSetup: () => cloudSetupSheet(false),
    cloudUpload: async () => moveOnline(false),
    cloudStartEmpty: async () => moveOnline(true),
    cloudDownload: async () => {
      if (!syncAllowed()) return;
      setSheet(`${sheetHead('Loading your records')}${loaderHTML('', 'Getting your records…', true)}`);
      try {
        const parts = await window.LHSync.download(session.uid);
        state = { ...LH.seed(T()), ...parts, version: 1 };
        // Messages tenants wrote on this phone stay here until tenants have their own accounts (Phase 4).
        state.messages = parts.messages || [];
        stripIds(state);
        saveLocal();
        setCloudPref({ uid: session.uid, since: new Date().toISOString() });
        startSync();
        closeSheet(); go('home'); render();
        toast(`Loaded ${state.tenants.length} tenants and ${state.payments.length} payments`);
      } catch (e) {
        console.warn(e);
        setSheet(`${sheetHead('Your records online')}<p class="muted">Couldn't load your records. Check your internet and try again.</p><button class="btn block mt" data-action="closeSheet">OK</button>`);
      }
    },
    cloudStop: () => {
      openSheet(`${sheetHead('Stop syncing on this device?')}<p class="muted">Your records stay online and on your other devices. This device keeps its own copy but stops sending and receiving changes.</p>
        <div class="btn-row mt"><button class="btn" data-action="closeSheet">Cancel</button><button class="btn danger" data-action="cloudStopYes">Stop syncing</button></div>`);
    },
    cloudStopYes: () => { window.LHSync.stop(); setCloudPref(null); closeSheet(); render(); toast('Syncing stopped on this device'); },
    logout: (d) => {
      const online = session && session.uid && (session.member || cloudPref().uid === session.uid);
      if (online && !d.sure && (navigator.onLine === false || (window.LHSync && window.LHSync.status !== 'online'))) {
        return openSheet(`${sheetHead('Some changes may not be sent yet')}<p class="muted">This phone isn't connected to your online records right now. If you log out, changes made here since it was last connected are lost.</p>
          <div class="btn-row mt"><button class="btn primary" data-action="closeSheet">Stay signed in</button><button class="btn danger" data-action="logout" data-sure="1">Log out anyway</button></div>`);
      }
      clearPin();
      if (session && session.uid && (session.member || cloudPref().uid === session.uid)) clearFiles();
      // Records kept online leave this device when you log out, so nobody else using it can see them.
      if (session && session.uid && (session.member || cloudPref().uid === session.uid)) {
        state = LH.seed(T()); saveLocal(); setCloudPref(null);
        session = null; saveSession();
        const done = () => { location.hash = ''; location.reload(); };
        Promise.all([window.LHCloud.signOut(), window.LHSync.forget()]).then(done, done);
        return;
      }
      if (window.LHSync && window.LHSync.ready) window.LHSync.stop(); if (session && session.uid && window.LHCloud && window.LHCloud.ready) window.LHCloud.signOut(); session = null; saveSession(); ui.login = { step: 'phone', phone: '' }; location.hash = ''; render(); scheduleRentNotes(true); },
    loginBack: () => { ui.login.step = 'phone'; render(); },
    skipPin: () => finishLogin(),
    pinSheet: () => openSheet(`${sheetHead(getPin() ? 'Change your PIN' : 'Set a PIN')}
      <form data-form="pinSet" autocomplete="off">${getPin() ? pinField('old', 'PIN you use now') : ''}${pinFields()}<button class="btn primary block lg" type="submit">Save PIN</button></form>
      ${getPin() ? '<button class="btn ghost block mt-s" data-action="pinOffSheet">Turn the PIN off</button>' : ''}`),
    pinOffSheet: () => setSheet(`${sheetHead('Turn the PIN off')}<form data-form="pinOff" autocomplete="off">${pinField('old', 'PIN you use now')}<button class="btn danger block lg" type="submit">Turn off</button></form>`),
    pinForgot: async () => {
      if (session && session.uid && window.LHCloud && window.LHCloud.ready) {
        lockSay('Sending a code to your phone…');
        try { await window.LHCloud.sendCode(session.phone); showLock('code'); } catch (e) { lockSay(e.message); }
      } else showLock('erase');
    },
    pinErase: () => { unlock(); actions.confirmReset({}); },
    pinBack: () => showLock(),
    pay: () => paySheet(),
    manualPay: () => { const t = myTenant(), a = acct(t); manualPaySheet(a.balance > 0 ? a.balance : a.per); },
    replyRent: () => messageSheet(session.id, 'rent'),
    replyNotice: (d) => messageSheet(session.id, d.id),
    writeLandlord: () => messageSheet(session.id, acct(myTenant()).balance > 0 ? 'rent' : null),
    messageTenant: (d) => messageSheet(d.id, null),
    conversation: (d) => {
      const t = byId(state.tenants, d.id); if (!t) return;
      const viewer = session.role === 'tenant' ? 'tenant' : 'landlord';
      if (viewer === 'tenant' && t.id !== session.id) return;
      let changed = false;
      messages().forEach((m) => { if (m.tenantId === t.id && m.from !== viewer && !m.read) { m.read = true; changed = true; } });
      if (changed) { save(); render(); }
      openSheet(`${sheetHead(viewer === 'tenant' ? `Messages with ${first(state.landlord.name)}` : `Messages with ${first(t.name)}`)}${threadHTML(t.id, viewer)}
        <button class="btn primary block mt" data-action="${viewer === 'tenant' ? 'writeLandlord' : 'messageTenant'}" data-id="${esc(t.id)}">${icon('chat', 'sm')}Write a message</button>`);
    },
    pickPromise: (d, el) => {
      const form = el.closest('form'); if (!form) return;
      const t = byId(state.tenants, form.tenant.value), when = parse(d.date);
      form.promise.value = d.date;
      if (form.promiseDate) form.promiseDate.value = d.date;
      form.text.value = `I'll pay ${money(acct(t).balance)} on ${LH.fmtLong(when)}.`;
      form.querySelectorAll('[data-action="pickPromise"]').forEach((c) => c.classList.toggle('active', c === el));
    },
    quickText: (d, el) => {
      const form = el.closest('form'); if (!form) return;
      if (form.promise.value && !/pay/i.test(d.text)) { form.promise.value = ''; if (form.promiseDate) form.promiseDate.value = ''; form.querySelectorAll('[data-action="pickPromise"]').forEach((c) => c.classList.remove('active')); }
      form.text.value = d.text;
      form.text.focus();
      form.text.setSelectionRange(form.text.value.length, form.text.value.length);
    },
    messageWhatsApp: (d, el) => {
      const form = el.closest('form');
      const text = (form && form.text.value.trim()) || (session.role === 'landlord' ? 'Dear Tenant,\n\n' : 'Hello, ');
      window.open(LH.waLink(d.phone, text), '_blank', 'noopener');
    },
    shareReference: (d) => { const t = byId(state.tenants, d.id); if (t) window.open(LH.waLink('', referenceText(t)), '_blank', 'noopener'); },
    copyReference: (d) => {
      const t = byId(state.tenants, d.id); if (!t) return;
      const text = referenceText(t);
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Rent reference copied'), () => toast("Couldn't copy. Use Share on WhatsApp instead."));
    },
    newRequest: () => {
      openSheet(`${sheetHead('Report a repair')}
        <form data-form="newRequest">
          <div class="field"><span class="label">What kind?</span><div class="seg">${['Plumbing', 'Electrical', 'Security', 'Doors & windows', 'Other'].map((c, i) => `<label><input type="radio" name="category" value="${c}" ${i === 0 ? 'checked' : ''}><span>${c}</span></label>`).join('')}</div></div>
          <label class="field"><span class="label">What's wrong?</span><textarea class="input" name="text" required maxlength="1000" style="min-height:110px" placeholder="e.g. The bathroom tap won't stop dripping"></textarea></label>
          <button class="btn primary block lg" type="submit">Send to ${esc(first(state.landlord.name))}</button>
        </form>`);
    },
    print: () => window.print(),
    editTenant: (d) => tenantFormSheet(byId(state.tenants, d.id)),
    editHouse: (d) => editHouseSheet(d.pid, d.house),
    smsPay: () => smsSheet(),
    smsAutoEnable: async () => {
      if (!window.LHNative) return;
      // Opens the phone's Notification access screen; nativeSmsSync finishes when they come back.
      smsWantsOn = true;
      const r = await window.LHNative.enable().catch(() => ({ granted: false }));
      if (r.granted) nativeSmsSync();
    },
    smsAutoOff: () => { lsSet(SMS_AUTO, null); render(); toast('Automatic payments turned off'); },
    // The names the landlord's lines are registered in: tenants' phones look for these in "money sent" messages.
    momoNames: () => {
      const cur = (state.landlord.momoNames || []).join('\n');
      openSheet(`${sheetHead('Names on your lines')}
        <form data-form="momoNames" autocomplete="off">
          <p class="small muted" style="margin-top:0">When a tenant pays you, their MoMo or Airtel message shows the name your line is registered in, for example <strong>HAGGAI MUKONKA</strong>. Landlord Hub already looks for your name, ${esc(state.landlord.name)}. If your line shows a different name, write it here, one per line.</p>
          <label class="field"><span class="sr">Names on your lines</span><textarea class="input" name="names" rows="3" placeholder="e.g. H MUKONKA">${esc(cur)}</textarea></label>
          <button class="btn primary block lg" type="submit">Save</button>
        </form>`);
    },
    tenantAutoOff: () => { lsSet(TEN_AUTO, null); render(); toast('Payments are no longer recorded by themselves'); },
    smsReviewWaiting: () => { const w = smsWaiting(); if (w.length) { openSheet(''); smsResults(w, false); } },
    smsClearWaiting: () => { state.smsWaiting = []; save(); render(); toast('List cleared'); },
    smsAgain: () => smsSheet(),
    addLine: (d, el) => {
      const list = el.closest('.field').querySelector('.lines');
      list.insertAdjacentHTML('beforeend', lineRow());
      list.lastElementChild.querySelector('input').focus();
    },
    removeLine: (d, el) => el.closest('.line-row').remove(),
    invite: (d) => inviteSheet(d.id),
    inviteSent: (d) => { const t = byId(state.tenants, d.id); if (t) { t.invite.sentAt = iso(T()); log(`Sent ${t.name} a link to join on the app`); save(); } },
    copyInvite: (d) => {
      const el = document.querySelector('.invite-msg'), text = d.msg || el.textContent;
      const done = () => toast('Message copied. Paste it in a chat to your tenant.');
      const fallback = () => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Message selected. Press copy on your phone.'); };
      try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
    },
    setEvery: (d, el) => {
      const inp = el.closest('form').querySelector('[name=every]');
      inp.value = d.v; inputs.every(inp);
    },
    setDueDay: (d, el) => {
      const form = el.closest('form'), inp = form.querySelector('[name=dueDay]');
      inp.value = d.v; inputs.dueDay(inp);
    },
    joinBack: () => { if (ui.join) { ui.join.step = 'phone'; render(); } },
    retryJoin: (d) => { delete shortJoins[d.code]; render(); },
  };

  function log(text) {
    state.activity.push({ id: LH.uid('a'), date: iso(T()), who: me().name.slice(0, 80), text: String(text).slice(0, 300), at: Date.now() });
  }

  function finishLogin() {
    // Signed in online: a tenant or caretaker is found from their landlord's list (Phase 4).
    if (ui.login.uid && window.LHSync && window.LHSync.ready) return finishOnlineLogin();
    const ph = LH.cleanPhone(ui.login.phone);
    const t = state.tenants.find((x) => x.phone === ph && !x.ended);
    const c = state.caretakers.find((x) => x.phone === ph);
    session = t ? { role: 'tenant', id: t.id } : c ? { role: 'caretaker', id: c.id } : { role: 'landlord', id: 'L1' };
    if (ui.login.uid) { session.uid = ui.login.uid; session.phone = ph; } // signed in online (Firebase)
    saveSession(); ui.login = { step: 'phone', phone: '' }; location.hash = '#/home'; render();
    toast(`Signed in as ${me().name.split(' ')[0]}`);
    if (session.uid && session.role === 'landlord') {
      if (cloudPref().uid === session.uid) startSync();
      else setTimeout(() => cloudSetupSheet(true), 600);
    }
  }

  /* Signed in with a phone number: is this a landlord, or a tenant or caretaker of one or more
     landlords? Their landlord's app lists their number; with more than one, they choose. */
  async function finishOnlineLogin() {
    const uid = ui.login.uid, ph = LH.cleanPhone(ui.login.phone);
    ui.login = { ...ui.login, busy: true, step: 'pin' };
    app.innerHTML = loaderHTML('One moment', 'Finding your records…');
    let found = [];
    try { found = await window.LHSync.findMemberships(ph); }
    catch (e) { console.warn(e); ui.login = { step: 'phone', phone: ph }; render(); return toast(navigator.onLine === false ? 'You need internet to sign in. Connect and try again.' : "Couldn't check your account just now. Try again in a minute."); }
    ui.login = { step: 'phone', phone: '' };
    if (!found.length) {
      session = { role: 'landlord', id: 'L1', uid, phone: ph };
      saveSession(); location.hash = '#/home'; render();
      toast('Signed in');
      if (cloudPref().uid === uid) startSync(); else setTimeout(() => cloudSetupSheet(true), 600);
      return;
    }
    if (found.length === 1) return openMembership(found[0], uid, ph);
    // More than one: choose which landlord's records to open (or their own, as a landlord).
    window.__lhChoices = found;
    app.innerHTML = `<div class="auth"><div class="auth-box"><div class="logo auth-logo" role="img" aria-label="Landlord Hub"></div>
      <h1>Which one?</h1><p class="lede">Your number is with more than one landlord.</p>
      <div class="list">${found.map((m, i) => `<button class="row" data-action="pickMembership" data-i="${i}"><span class="tile">${icon(m.role === 'tenant' ? 'user' : 'key')}</span><div class="grow"><div class="title">${m.role === 'tenant' ? 'As a tenant' : 'As a caretaker'}</div><div class="meta" id="lname-${i}">Loading the landlord's name…</div></div>${icon('chev', 'chev')}</button>`).join('')}
        <button class="row" data-action="pickMembership" data-i="landlord"><span class="tile">${icon('building')}</span><div class="grow"><div class="title">My own properties</div><div class="meta">As a landlord</div></div>${icon('chev', 'chev')}</button></div></div></div>`;
    window.__lhPick = { uid, ph };
    found.forEach((m, i) => window.LHCloud.app.firestore().collection('landlords').doc(m.lid).get().then((d) => { const el = document.getElementById('lname-' + i); if (el && d.exists) el.textContent = `${d.data().business || d.data().name}`; }).catch(() => {}));
  }
  // Open a tenant's or caretaker's share of their landlord's records on this device.
  async function openMembership(m, uid, ph) {
    app.innerHTML = loaderHTML('One moment', `Getting your ${m.role === 'tenant' ? 'rent and receipts' : 'properties'}…`);
    try {
      const share = await window.LHSync.downloadMember({ ...m, phone: ph });
      if (m.role === 'tenant' && !share.tenants.length) throw new Error('no tenancy');
      state = share; saveLocal();
      session = { role: m.role, id: m.refId, uid, phone: ph, member: m };
      saveSession(); location.hash = '#/home'; render();
      startMemberSync();
      toast(`Signed in as ${first(me().name)}`);
    } catch (e) {
      console.warn(e);
      session = null; saveSession(); render();
      toast("Couldn't open your records. Check your internet and try again.");
    }
  }
  function startMemberSync() {
    if (!(window.LHSync && window.LHSync.ready && session && session.member)) return;
    window.LHSync.startMember({ ...session.member, phone: session.phone }, {
      get: () => state,
      changed: onRemoteChange,
      status: (st) => { syncStatus = st; loadingBar(st === 'connecting'); const el = document.getElementById('sync-status'); if (el) el.outerHTML = syncStatusHTML(); },
    });
  }

  /* The first time on a device: copy its records online, start with none, or load the records
     already online from another device. */
  async function cloudSetupSheet(afterLogin) {
    if (!syncAllowed()) return;
    openSheet(`${sheetHead('Your records online')}${loaderHTML('', 'Checking your online records…', true)}`);
    let exists;
    try { exists = await window.LHSync.remoteExists(session.uid); }
    catch (e) { return setSheet(`${sheetHead('Your records online')}<p class="muted">Couldn't check your online records. Connect to the internet and try again from More → Your records online.</p><button class="btn block mt" data-action="closeSheet">OK</button>`); }
    if (!sheetRoot.classList.contains('open')) return;
    const n = (k) => (state[k] || []).length;
    if (exists) {
      return setSheet(`${sheetHead('Your records are online')}
        <p class="muted">This account already has records online, from another phone or computer. Load them onto this device so it shows the same records.</p>
        <div class="banner warn">${icon('info', 'sm')}<span>The records on this device (${n('tenants')} tenants, ${n('payments')} payments) will be replaced by your online records.</span></div>
        <button class="btn primary block lg mt" data-action="cloudDownload">${icon('download', 'sm')}Load my online records</button>
        <button class="btn ghost block mt-s" data-action="closeSheet">${afterLogin ? 'Not now' : 'Cancel'}</button>`);
    }
    setSheet(`${sheetHead('Keep your records online?')}
      <p class="muted">Your records are saved on this device only. Put them online so they're safe if this phone is lost, and so your other phones and computers show the same tenants and payments. It still works with no internet.</p>
      <div class="card pad mt"><div class="title" style="font-weight:650">The records on this device</div><div class="small muted">${n('properties')} properties · ${n('units')} houses, rooms and shops · ${n('tenants')} tenants · ${n('payments')} payments</div></div>
      <button class="btn primary block lg mt" data-action="cloudUpload">${icon('send', 'sm')}Move these records online</button>
      <button class="btn block mt-s" data-action="cloudStartEmpty">Start online with no records</button>
      <button class="btn ghost block mt-s" data-action="closeSheet">${afterLogin ? 'Not now' : 'Cancel'}</button>
      <p class="small faint mt">Records are stored with Google Firebase in Johannesburg, South Africa. Only you can see them.</p>`);
  }

  // Copy this device's records online (or start online with none), then keep in step.
  async function moveOnline(empty) {
    if (!syncAllowed()) return;
    const u = window.LHCloud.user(); if (!u) return toast('Sign in again with your phone number first');
    if (navigator.onLine === false) return toast('You need internet for the first copy. Connect and try again.');
    if (empty) {
      const L0 = state.landlord;
      state = { ...LH.seed(T()), landlord: L0 };
      ['properties', 'rooms', 'units', 'tenants', 'tenancies', 'caretakers', 'payments', 'notices', 'requests', 'messages', 'activity', 'deductions', 'documents', 'proofs', 'deliveries', 'smsWaiting'].forEach((k) => { state[k] = []; });
      state.remindedAt = {}; state.receiptSeq = 0;
    }
    // The online records belong to the number you signed in with.
    state.landlord.phone = LH.cleanPhone(u.phone);
    stripIds(state);
    setSheet(`${sheetHead('Moving your records online')}${loaderHTML('', 'Copying your records… keep the app open.', true)}`);
    try {
      const count = await window.LHSync.upload(session.uid, state, u.phone);
      saveLocal();
      setCloudPref({ uid: session.uid, since: new Date().toISOString() });
      log(empty ? 'Started keeping records online' : `Moved ${state.tenants.length} tenants and ${state.payments.length} payments online`);
      startSync(); save();
      setSheet(`${sheetHead('Your records are online')}<div class="empty">${icon('check')}<div class="mt-s"><strong>${count} records copied.</strong><br>Sign in with your number on another phone or computer to see the same records.</div></div><button class="btn primary block lg mt" data-action="closeSheet">Done</button>`);
      render();
    } catch (e) {
      console.warn(e);
      const why = e && e.code === 'permission-denied' ? "Firebase didn't accept them. Sign out and sign in again with your number, then try again." : 'Check your internet and try again.';
      setSheet(`${sheetHead('Your records online')}<p class="muted">Couldn't copy your records online. ${why}</p><button class="btn block mt" data-action="closeSheet">OK</button>`);
    }
  }

  function cloudCard() {
    if (!window.LHSync || !window.LHSync.ready) return '';
    const head2 = '<section class="section"><div class="section-head"><h2>Your records online</h2></div>';
    if (!session.uid) {
      return `${head2}<div class="card pad link-card"><span class="at-icon">${icon('shield')}</span><div class="grow"><strong>Only on this device</strong><div class="small muted">Sign in with your phone number (not the demo) to keep your records safe online and see them on your other phones and computers.</div>
        <button class="btn primary sm mt-s" data-action="logout">Sign in with my number</button></div></div></section>`;
    }
    if (syncOn()) {
      return `${head2}<div class="card pad link-card ok"><span class="at-icon">${icon('check')}</span><div class="grow"><strong>On: your records are kept online</strong><div class="small muted">Changes made on your other phones and computers appear here by themselves.</div>
        <div class="mt-s">${syncStatusHTML()}</div>
        <button class="link-btn mt-s" data-action="cloudStop">Stop syncing on this device</button></div></div></section>`;
    }
    return `${head2}<div class="card pad link-card"><span class="at-icon">${icon('shield')}</span><div class="grow"><strong>Only on this device</strong><div class="small muted">Put your records online so they're safe if this phone is lost, and use them on your other phones and computers.</div>
      <button class="btn primary sm mt-s" data-action="cloudSetup">Set up</button></div></div></section>`;
  }

  /* ---------- Forms ---------- */
  const forms = {
    phone: async (f) => {
      const ph = LH.cleanPhone(f.get('phone'));
      if (ph.length !== 10) return toast('Enter a 9-digit Zambian number, like 96 123 4567');
      if (ui.login.busy) return;
      // Without Firebase (it failed to load), fall back to the on-screen demo code.
      if (!window.LHCloud || !window.LHCloud.ready) {
        ui.login = { step: 'otp', phone: ph, code: String(Math.floor(100000 + Math.random() * 900000)) }; return render();
      }
      ui.login = { step: 'phone', phone: ph, busy: true }; render();
      try {
        await window.LHCloud.sendCode(ph);
        ui.login = { step: 'otp', phone: ph, cloud: true }; render();
      } catch (e) {
        ui.login = { step: 'phone', phone: ph }; render(); toast(e.message);
      }
    },
    otp: async (f) => {
      const code = String(f.get('otp')).trim();
      if (!ui.login.cloud) {
        if (code !== ui.login.code) return toast("That code doesn't match. Check it and try again.");
        ui.login.step = 'pin'; return pinReady ? render() : finishLogin();
      }
      if (ui.login.busy) return;
      ui.login.busy = true; render();
      try {
        const u = await window.LHCloud.confirmCode(code);
        ui.login = { ...ui.login, busy: false, step: 'pin', uid: u.uid }; if (pinReady) render(); else finishLogin();
      } catch (e) {
        ui.login.busy = false; render(); toast(e.message);
      }
    },
    pin: async (f) => { if (await savePin(f)) finishLogin(); },
    pinSet: async (f) => { if (getPin() && !(await checkPin(f.get('old')))) return; if (await savePin(f)) { closeSheet(); render(); toast('PIN saved'); } },
    pinOff: async (f) => { if (await checkPin(f.get('old'))) { clearPin(); closeSheet(); render(); toast('PIN turned off'); } },
    unlock: async (f, form) => { if (await checkPin(f.get('pin'))) unlock(); else if (document.getElementById('lock')) { form.reset(); lockSay(); } },
    unlockCode: async (f) => {
      try {
        const u = await window.LHCloud.confirmCode(String(f.get('otp')).trim());
        if (u.uid !== session.uid) throw new Error("That number doesn't match this account.");
        clearPin(); unlock(); render(); toast('Unlocked. Set a new PIN under Account & privacy.');
      } catch (e) { lockSay(e.message); }
    },
    sendMessage: (f) => {
      if (session.role === 'caretaker') return;
      const tenantSide = session.role === 'tenant';
      const t = byId(state.tenants, f.get('tenant')); if (!t) return;
      if (tenantSide && t.id !== session.id) return;
      const text = String(f.get('text') || '').trim();
      if (!text) return toast('Write a message first');
      if (text.length > 500) return toast('Keep it under 500 characters');
      let promise = String(f.get('promise') || '');
      if (!tenantSide || !/^\d{4}-\d{2}-\d{2}$/.test(promise) || promise <= iso(T())) promise = null;
      const about = f.get('about') || null;
      messages().push({ id: LH.uid('m'), tenantId: t.id, propertyId: unitOf(t).propertyId, from: tenantSide ? 'tenant' : 'landlord', about, promise, text, date: iso(T()), at: Date.now(), read: false });
      if (tenantSide) log(promise ? `${t.name} said they'll pay on ${fmtDay(parse(promise))}` : `${t.name} sent ${first(state.landlord.name)} a message`);
      save(); closeSheet(); render();
      toast(`Sent to ${tenantSide ? first(state.landlord.name) : first(t.name)}`);
    },
    recordPayment: (f) => {
      const t = byId(state.tenants, f.get('tenant'));
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!t || !(amount > 0)) return toast('Choose a tenant and an amount');
      const isCare = session.role === 'caretaker';
      if (isCare && session.member && (f.get('method') || 'Cash') !== 'Cash') return toast('Caretakers record cash payments only');
      const p = addPayment({ tenantId: t.id, amount, date: f.get('date') && f.get('date') <= iso(T()) ? f.get('date') : iso(T()), method: f.get('method') || 'Cash', ref: (f.get('ref') || '').trim().slice(0, 60), by: isCare ? 'caretaker' : 'landlord', byName: me().name, status: 'confirmed' });
      paidSheet(p, isCare ? `${t.name} · receipt ready` : `${t.name} · ${p.method} · receipt ready`);
    },
    pay: (f) => {
      const t = myTenant(), net = LH.network(t.phone);
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!(amount > 0)) return toast('Enter an amount');
      setSheet(`<div class="waiting"><div class="pulse">${icon('phone', 'lg')}</div>
        <h2 style="font:650 20px/1.25 var(--font-display)">Check your phone</h2>
        <p class="muted mt-s">Approve <strong>${money(amount)}</strong> with your ${LH.wallet(net)} PIN.<br>Demo only: nothing was sent and no money moves.</p>
        <div class="small faint mt">Waiting for ${net}…</div>
        <button class="btn ghost block mt" data-action="closeSheet">Cancel</button></div>`);
      const pending = setTimeout(() => {
        if (!sheetRoot.querySelector('.waiting')) return; // cancelled
        const p = addPayment({ tenantId: t.id, amount, date: iso(T()), method: LH.wallet(net), ref: (net === 'MTN' ? 'MP' : 'CI') + Math.floor(1e9 + Math.random() * 9e9), by: 'tenant', byName: t.name, status: 'confirmed' });
        paidSheet(p, `${LH.wallet(net)} · demo payment`);
      }, 3200);
      sheetRoot.addEventListener('click', function once(e) { if (e.target.closest('[data-action=closeSheet]')) { clearTimeout(pending); sheetRoot.removeEventListener('click', once); } });
    },
    manualPay: (f) => {
      const t = myTenant();
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!(amount > 0)) return toast('Enter the amount you sent');
      state.payments.push({ id: LH.uid('p'), tenantId: t.id, amount, date: iso(T()), method: f.get('method'), ref: (f.get('ref') || '').trim().slice(0, 60), by: 'tenant', byName: t.name.slice(0, 80), status: 'pending', proof: '', note: (f.get('note') || '').trim().slice(0, 300), at: Date.now() });
      save(); closeSheet(); render();
      toast(`Sent. ${first(state.landlord.name)} will confirm it.`);
    },
    payLink: (f, form) => sendPayLink(f, form),
    remindPicked: (f) => {
      const ids = f.getAll('to');
      if (!ids.length) return toast('Tick at least one tenant');
      remindSheet(ids, { back: true });
    },
    sendNotice: (f) => {
      const title = f.get('title').trim(), body = f.get('body').trim();
      if (/\[[^\]]+\]/.test(title + body)) return toast('Fill in the [bracketed] parts first');
      const ch = f.getAll('ch');
      if (!ch.length) return toast('Choose at least one way to send');
      const ids = f.getAll('to');
      if (!ids.length) return toast('Tick at least one tenant to send to');
      // Store it in the simplest form: everyone, one building, one tenant, or a list.
      const everyone = activeTenants().map((t) => t.id);
      const prop = state.properties.find((p) => { const inP = everyone.filter((id) => unitOf(byId(state.tenants, id)).propertyId === p.id); return inP.length && inP.length === ids.length && inP.every((id) => ids.includes(id)); });
      const aud = ids.length === everyone.length ? 'all' : prop ? prop.id : ids.length === 1 ? ids[0] : ids;
      const n = { id: LH.uid('n'), title, body, audience: aud, channels: ch, date: iso(T()), at: Date.now() };
      state.notices.push(n);
      if (ch.includes('app')) audienceTenants(aud).filter(isLinked).forEach((t) => logDelivery('notice', n.id, t, 'app', 'sent'));
      const count = audienceTenants(aud).length;
      log(`Wrote "${title}" for ${audienceName(aud)}`);
      save(); closeSheet(); go('notices'); render();
      if (ch.includes('whatsapp') || ch.includes('sms')) setTimeout(() => noticeSendSheet(n.id), 450);
      else toast(`In the app for ${count} tenant${count === 1 ? '' : 's'}`);
    },
    helperAnswer: (f) => answerHelper(String(f.get('v') || '')),
    momoNames: (f) => {
      const names = String(f.get('names') || '').split(/\n|,/).map((x) => x.replace(/[^A-Za-z' .-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase()).filter((x) => x.split(' ').length >= 2 && x.split(' ').some((w) => w.length >= 3)).slice(0, 4);
      state.landlord.momoNames = [...new Set(names)];
      log('Updated the names on your MoMo and Airtel lines');
      save(); closeSheet(); render(); toast(names.length ? 'Saved' : 'Removed');
    },
    addTenant: (f) => {
      const returning = f.get('who') === 'returning';
      const phone = returning ? '' : LH.cleanPhone(f.get('phone'));
      if (!returning && phone.length !== 10) return toast('Check the phone number');
      const dueDay = Math.round(Number(f.get('dueDay')));
      if (!(dueDay >= 1 && dueDay <= 31)) return toast('Rent due day must be from 1 to 31');
      const every = Math.round(Number(f.get('every')) || 1);
      if (!(every >= 1 && every <= 24)) return toast('Payment period must be from 1 to 24 months');
      const unitId = resolvePlace(f.get('unit'));
      if (!unitId) return toast('That house is full. Choose another house or add bed spaces.');
      const since = f.get('since') || iso(T());
      const back = f.get('who') === 'returning' ? byId(state.tenants, f.get('returning')) : null;
      if (f.get('who') === 'returning' && !back) return toast('Choose who is coming back');
      let t;
      if (back) {
        // Someone who rented before: a new tenancy on the same person, so all their history stays together.
        t = back;
        Object.assign(t, { lines: readLines(f, t.phone) });
        setRemind(t, f);
        LH.startTenancy(state, t, unitId, since, { dueDay, every, deposit: Number(f.get('deposit')) || 0 });
        log(`${t.name} came back, now in ${unitOf(t).label}, ${propOf(unitOf(t)).name}`);
      } else {
        t = { id: LH.uid('t'), name: f.get('name').trim(), phone, lines: readLines(f, phone), momoName: momoNameOf(f) };
        setRemind(t, f);
        state.tenants.push(t);
        LH.startTenancy(state, t, unitId, since, { dueDay, every, deposit: Number(f.get('deposit')) || 0 });
        inviteData(t); // creates their personal invite
        log(`Added ${t.name} to ${unitOf(t).label}, ${propOf(unitOf(t)).name}`);
      }
      save(); closeSheet(); go('tenant/' + t.id);
      if (!back) setTimeout(() => inviteSheet(t.id, true), 450); // after the page has slid in
      else toast(`Welcome back, ${first(t.name)}`);
    },
    editTenant: (f) => {
      const t = byId(state.tenants, f.get('id')); if (!t) return;
      const phone = LH.cleanPhone(f.get('phone'));
      if (phone.length !== 10) return toast('Check the phone number');
      const dueDay = Math.round(Number(f.get('dueDay')));
      if (!(dueDay >= 1 && dueDay <= 31)) return toast('Rent due day must be from 1 to 31');
      const every = Math.round(Number(f.get('every')) || 1);
      if (!(every >= 1 && every <= 24)) return toast('Payment period must be from 1 to 24 months');
      Object.assign(t, { name: f.get('name').trim(), phone, lines: readLines(f, phone), momoName: momoNameOf(f) });
      setRemind(t, f);
      // The current tenancy's terms (the space itself can't be changed here).
      const tn = LH.currentTenancy(state, t);
      if (tn && !tn.moveOut) Object.assign(tn, { dueDay, every, deposit: Number(f.get('deposit')) || 0, name: t.name, phone: t.phone, moveIn: f.get('since') || tn.moveIn });
      LH.mirrorTenancy(state, t);
      log(`Updated ${t.name}'s details`);
      save(); closeSheet(); render(); toast('Changes saved');
    },
    joinPhone: (f) => {
      const j = ui.join; if (!j) return;
      const phone = LH.cleanPhone(f.get('phone'));
      if (phone !== LH.cleanPhone(j.data.t.phone)) return toast(`That number doesn't match the invite. Use the one ending in ${j.data.t.phone.slice(-3)}.`);
      j.step = 'otp'; j.otp = String(Math.floor(100000 + Math.random() * 900000)); render();
    },
    joinOtp: (f) => {
      const j = ui.join; if (!j) return;
      if (String(f.get('otp')).trim() !== j.otp) return toast('That code is not right. Check it and try again.');
      if (session && session.uid) return toast('You are signed in on this phone. Log out first, then open the link again.');
      const t = acceptInvite(j.data);
      ui.join = null;
      session = { role: 'tenant', id: t.id }; saveSession();
      lastRoute = ''; location.hash = '#/home'; render();
      toast(`You're linked to ${first(j.data.l.name)}`);
    },
    deduction: (f) => {
      const amount = Math.round(Number(f.get('amount')) * 100) / 100;
      if (!(amount > 0)) return toast('Enter an amount');
      const x = { id: LH.uid('d'), amount, reason: f.get('reason'), propertyId: f.get('property') || '', date: f.get('date') || iso(T()), note: (f.get('note') || '').trim() };
      state.deductions.push(x);
      log(`Recorded a ${money(amount)} deduction (${x.reason})`);
      save(); closeSheet(); go('collections/' + x.date.slice(0, 4)); render(); toast(`${money(amount)} deduction saved`);
    },
    /* Adding a property takes two taps: "Check and add" shows what will be created, and only
       "Yes, add it" creates it. A slip of the finger (or the keyboard's Go key) never adds one. */
    addProperty: (f) => {
      const name = String(f.get('name') || '').trim(), area = String(f.get('area') || '').trim();
      if (!name) return toast('Give the property a name');
      if (!area) return toast('Enter the location');
      const p = { id: LH.uid('P'), name, area, kind: ['flats', 'boarding', 'shops'].includes(f.get('kind')) ? f.get('kind') : 'flats' };
      state.properties.push(p);
      log(`Added ${p.name}`);
      save(); closeSheet(); go('property/' + p.id);
      setTimeout(() => roomsSheet(p.id), 450);
    },
    // Rooms: "Check and add" shows what will be created; only "Yes, add them" saves.
    addRooms: (f, form) => {
      const p = byId(state.properties, f.get('pid')); if (!p) return;
      const names = f.getAll('roomName').map((x) => String(x).trim()), spaces = f.getAll('roomSpaces').map((x) => Math.round(Number(x)));
      const same = !!f.get('sameRent'), rent = Math.round(Number(f.get('rent')));
      const rents = same ? names.map(() => rent) : f.getAll('roomRent').map((x) => Math.round(Number(x)));
      const service = Math.round(Number(f.get('service')) || 0), term = p.kind === 'boarding';
      const flats = oneEach(p), W1 = placeWord(p, 1), W2 = placeWord(p, 2);
      const every = flats ? Math.round(Number(f.get('every')) || 1) : 1;
      if (flats && !(every >= 1 && every <= 12)) return toast('Choose how often they pay: every 1 to 12 months');
      if (!names.length) return toast(flats ? `Enter how many ${W2}` : 'Enter how many rooms');
      if (names.some((x) => !x)) return toast('Give every room a name');
      if (spaces.some((x) => !(x >= 1 && x <= 20))) return toast('Each room takes 1 to 20 people');
      if (rents.some((x) => !(x > 0))) return toast(same ? 'Enter the rent per space' : 'Enter a rent for every room');
      const taken = new Set(roomsOf(p.id).map((r) => r.name));
      if (names.some((x) => taken.has(x)) || new Set(names).size !== names.length) return toast('Every room needs its own name');
      const total = spaces.reduce((a, b) => a + b, 0);
      if (form.dataset.step !== 'review') {
        form.dataset.step = 'review';
        form.querySelector('#add-fields').hidden = true;
        const box = form.querySelector('#add-review');
        const howOftenText = every === 1 ? 'Paid every month' : every === 12 ? 'Paid once a year' : `Paid every ${every} months`;
        box.innerHTML = flats
          ? `<div class="r-cap">Check before adding</div><div class="add-review-name">${esc(p.name)}</div>
          <div class="add-review-sum"><strong>${names.length} ${names.length === 1 ? W1 : W2}</strong><br>${names.slice(0, 8).map((x, i) => `${esc(x)}: ${money(rents[i])} a month`).join('<br>')}${names.length > 8 ? `<br>and ${names.length - 8} more` : ''}${service ? `<br>+ ${money(service)} service charge a month` : ''}<br>${howOftenText}</div>`
          : `<div class="r-cap">Check before adding</div><div class="add-review-name">${esc(p.name)}</div>
          <div class="add-review-sum"><strong>${names.length} room${names.length === 1 ? '' : 's'}, ${total} space${total === 1 ? '' : 's'}</strong><br>${names.slice(0, 8).map((x, i) => `${esc(x)}: ${spaces[i]} ${spaces[i] === 1 ? 'space' : 'spaces'} · ${money(rents[i])} per ${term ? 'term' : 'month'}`).join('<br>')}${names.length > 8 ? `<br>and ${names.length - 8} more` : ''}${service ? `<br>+ ${money(service)} service charge per space` : ''}</div>`;
        box.hidden = false;
        form.querySelector('#add-submit').textContent = 'Yes, add them';
        form.querySelector('#add-back').hidden = false;
        sheetRoot.querySelector('.sheet').scrollTop = 0;
        return;
      }
      names.forEach((nm, i) => {
        const room = { id: LH.uid('rm'), propertyId: p.id, name: nm };
        state.rooms.push(room);
        addSpaces(room, p, flats ? 1 : spaces[i], rents[i], service, 1);
        // How often tenants of these flats pay, used as the starting choice when adding a tenant.
        if (flats && every > 1) unitsIn(room).forEach((u) => { u.every = every; });
      });
      if (flats) {
        log(`Added ${names.length} ${names.length === 1 ? W1 : W2} to ${p.name}`);
        save(); closeSheet(); render(); toast(`${names.length} ${names.length === 1 ? W1 : W2} added. Tap one to add a tenant.`);
        return;
      }
      log(`Added ${names.length} room${names.length === 1 ? '' : 's'} (${total} spaces) to ${p.name}`);
      save(); closeSheet(); render(); toast(`${names.length} room${names.length === 1 ? '' : 's'} added. Tap a space to add a tenant.`);
    },
    editRoom: (f) => {
      const room = (state.rooms || []).find((r) => r.id === f.get('id')); if (!room) return;
      const p = byId(state.properties, room.propertyId), us = unitsIn(room);
      const name = String(f.get('name') || '').trim(), want = Math.round(Number(f.get('spaces'))), rent = Math.round(Number(f.get('rent')));
      const taken = us.filter((u) => tenantIn(u)).length;
      if (!name) return toast('Give the room a name');
      if (name !== room.name && roomsOf(p.id).some((r) => r.name === name)) return toast(`There is already a room called ${name}`);
      if (!(want >= 1 && want <= 20)) return toast('A room takes 1 to 20 people');
      if (want < taken) return toast(`${taken} people live here, so it needs at least ${taken} spaces`);
      if (!(rent > 0)) return toast('Enter the rent per space');
      const from = f.get('from') || iso(T());
      room.name = name;
      us.forEach((u) => { const onDay = LH.rateAt(u, from); if (onDay.rent !== rent) LH.setRate(u, from, rent, onDay.service); });
      if (want > us.length) addSpaces(room, p, want - us.length, rent, (us[0] && rateNow(us[0]).service) || 0, us.length + 1);
      else if (want < us.length) {
        // Remove empty spaces only, the last ones first; a space someone once rented is kept for their history.
        const used = new Set((state.tenancies || []).map((tn) => tn.unitId));
        const drop = us.filter((u) => !tenantIn(u) && !used.has(u.id)).reverse().slice(0, us.length - want).map((u) => u.id);
        if (drop.length < us.length - want) return toast('Some empty spaces were rented before, so they are kept for their history');
        state.units = state.units.filter((u) => !drop.includes(u.id));
      }
      relabel(room, p);
      log(`Updated ${room.name} at ${p.name}`);
      save(); closeSheet(); render(); toast('Room saved');
    },
    readSms: (f) => smsResults(LH.parseMoneySms(f.get('sms'))),
    // A message from an unknown number: record it for the chosen tenant and remember the number.
    smsAssign: (f, form) => {
      const x = (ui.smsAsk || [])[Number(f.get('i'))], t = byId(state.tenants, f.get('tenant'));
      if (!x || !t) return toast('Choose who paid');
      const m = x.m;
      if (alreadyRecorded(m)) return toast('That payment is already recorded');
      const p = recordFromSms(t, m, me().name);
      if (m.phone && m.phone !== LH.cleanPhone(t.phone) && !(t.lines || []).includes(m.phone)) t.lines = [...(t.lines || []), m.phone];
      log(`Recorded ${money(m.amount)} from ${t.name} using a mobile money message${m.phone ? ` (line ${LH.prettyPhone(m.phone)} saved)` : ''}`);
      save(); render();
      form.outerHTML = `<div class="card pad sms-ask done"><span class="tile">${icon('check')}</span><div><div class="title" style="font-weight:700">${money(m.amount)} recorded for ${esc(t.name)}</div><div class="meta">Receipt ${esc(p.receipt)}${m.phone ? ` · ${LH.prettyPhone(m.phone)} saved to their lines` : ''}</div></div></div>`;
      toast(`${money(m.amount)} recorded for ${first(t.name)}`);
    },
    editProperty: (f) => {
      const p = byId(state.properties, f.get('pid')); if (!p) return;
      const name = String(f.get('name') || '').trim(), area = String(f.get('area') || '').trim();
      if (!name) return toast('Give the property a name');
      if (!area) return toast('Enter the area and town');
      const units = state.units.filter((u) => u.propertyId === p.id);
      const mode = f.get('mode') || 'keep', serviceGiven = String(f.get('service') || '').trim() !== '';
      const changed = [];
      if (units.length && (mode !== 'keep' || serviceGiven)) {
        const problem = rentChangeProblem(f); if (problem) return toast(problem);
        const from = f.get('from');
        units.forEach((u) => {
          const r = plannedRate(u, f);
          if (!(r.rent > 0)) return;
          if (LH.setRate(u, from, r.rent, r.service)) changed.push({ u, cur: r.cur, rent: r.rent, service: r.service });
        });
      }
      const renamed = p.name !== name || p.area !== area;
      p.name = name; p.area = area;
      if (changed.length) log(`Changed the rent at ${p.name} from ${fmtDay(parse(f.get('from')))} (${changed.length} ${unitWord(p, changed.length)})`);
      else if (renamed) log(`Updated the details of ${p.name}`);
      save(); closeSheet(); render();
      toast(changed.length ? `New rent from ${fmtDay(parse(f.get('from')))} for ${changed.length} ${unitWord(p, changed.length)}` : 'Changes saved');
      if (changed.length) setTimeout(() => afterRentChange(p, changed, f.get('from')), 450);
    },
    editRents: (f) => {
      const p = byId(state.properties, f.get('pid')); if (!p) return;
      const from = f.get('from');
      const units = state.units.filter((u) => u.propertyId === p.id);
      const plans = [];
      for (const u of units) {
        const label = String(f.get('label_' + u.id) || '').trim(), rent = Math.round(Number(f.get('rent_' + u.id))), svc = Math.round(Number(f.get('svc_' + u.id)) || 0);
        if (!label) return toast('Every place needs a name');
        if (!(rent > 0)) return toast(`Enter the rent for ${label}`);
        if (svc < 0) return toast(`Check the service charge for ${label}`);
        plans.push({ u, label, rent, svc });
      }
      const changed = [];
      plans.forEach(({ u, label, rent, svc }) => {
        const cur = LH.rateAt(u, LH.addDays(parse(from), -1));
        if (label !== u.label) { u.label = label; if (u.house) u.house = label.includes(' · ') ? label.split(' · ')[0] : u.house; }
        // Only units whose rent was actually edited change; a rise already booked for that day stays.
        const onDay = LH.rateAt(u, from);
        if (onDay.rent === rent && onDay.service === svc) return;
        if (LH.setRate(u, from, rent, svc)) changed.push({ u, cur, rent, service: svc });
      });
      if (changed.length) log(`Changed the rent of ${changed.length} ${unitWord(p, changed.length)} at ${p.name} from ${fmtDay(parse(from))}`);
      save(); closeSheet(); render();
      toast(changed.length ? `New rent from ${fmtDay(parse(from))} for ${changed.length} ${unitWord(p, changed.length)}` : 'Changes saved');
      if (changed.length) setTimeout(() => afterRentChange(p, changed, from), 450);
    },
    editHouse: (f) => {
      const pid = f.get('pid'), old = f.get('house'), name = f.get('name').trim();
      const want = Math.round(Number(f.get('beds'))), rent = Number(f.get('rent'));
      const us = state.units.filter((u) => u.propertyId === pid && houseOf(u) === old);
      const taken = us.filter((u) => tenantIn(u)).length;
      if (!name) return toast('Give the house a name');
      if (name !== old && state.units.some((u) => u.propertyId === pid && houseOf(u) === name)) return toast(`There is already a house called ${name}`);
      if (!(want >= 1 && want <= 40)) return toast('A house needs 1 to 40 bed spaces');
      if (want < taken) return toast(`${taken} tenants live here, so it needs at least ${taken} bed spaces`);
      if (!(rent > 0)) return toast('Enter the rent per bed space');
      const used = new Set((state.tenancies || []).map((x) => x.unitId)); // once rented: kept for their history
      if (us.length - want > us.filter((u) => !tenantIn(u) && !used.has(u.id)).length) return toast('Some empty bed spaces were rented before, so they are kept for their history');
      const bedNo = (u) => Number((u.label.match(/(\d+)\s*$/) || [])[1]) || 0;
      // Rename and set the rent on every bed space in the house.
      const from = f.get('from') || iso(T());
      us.forEach((u) => { u.house = name; u.label = u.label.includes(' · ') ? `${name} · ${u.label.split(' · ').slice(1).join(' · ')}` : `${name} · ${u.label}`; const onDay = LH.rateAt(u, from); if (onDay.rent !== rent) LH.setRate(u, from, rent, onDay.service); });
      if (want > us.length) {
        let next = Math.max(us.length, ...us.map(bedNo));
        for (let i = us.length; i < want; i++) state.units.push({ id: LH.uid('U'), propertyId: pid, house: name, label: `${name} · Bed ${++next}`, rent, service: us[0] ? us[0].service || 0 : 0, serviceName: 'Service charge', period: 'term' });
      } else if (want < us.length) {
        // Remove empty bed spaces only, highest numbers first.
        const drop = us.filter((u) => !tenantIn(u) && !used.has(u.id)).sort((a, b) => bedNo(b) - bedNo(a)).slice(0, us.length - want).map((u) => u.id);
        state.units = state.units.filter((u) => !drop.includes(u.id));
      }
      log(`Updated ${name}: ${want} bed spaces at ${money(rent)} per term`);
      save(); closeSheet(); render(); toast(`${name} saved · ${want} bed spaces`);
    },
    addBeds: (f) => {
      const pid = f.get('pid'), pick = f.get('house');
      const house = (pick === '__new' ? f.get('newHouse') : pick || '').trim();
      const n = Math.round(Number(f.get('beds'))), rent = Number(f.get('rent'));
      if (!house) return toast('Give the house a name');
      if (!(n >= 1 && n <= 40)) return toast('Add 1 to 40 bed spaces');
      if (!(rent > 0)) return toast('Enter the rent per bed space');
      const have = state.units.filter((u) => u.propertyId === pid && houseOf(u) === house).length;
      for (let b = 1; b <= n; b++) state.units.push({ id: LH.uid('U'), propertyId: pid, house, label: `${house} · Bed ${have + b}`, rent, service: 0, serviceName: 'Service charge', period: 'term' });
      log(`Added ${n} bed space${n === 1 ? '' : 's'} to ${house}`);
      save(); closeSheet(); render(); toast(`${n} bed space${n === 1 ? '' : 's'} added to ${house}`);
    },
    addUnit: (f) => {
      const u = { id: LH.uid('U'), propertyId: f.get('pid'), label: f.get('label').trim(), rent: Number(f.get('rent')), service: Number(f.get('service')) || 0, serviceName: 'Service charge', period: f.get('period') };
      state.units.push(u); save(); closeSheet(); render(); toast(`${u.label} added`);
    },
    inviteCaretaker: (f) => {
      const phone = LH.cleanPhone(f.get('phone'));
      const props = f.getAll('props');
      if (phone.length !== 10) return toast('Check the phone number');
      if (!props.length) return toast('Choose at least one property');
      const c = { id: LH.uid('C'), name: f.get('name').trim(), phone, propertyIds: props, since: iso(T()) };
      state.caretakers.push(c); log(`Added ${c.name} as caretaker`);
      save(); render();
      const msg = `Dear ${c.name},\n\nYou have been added as a caretaker for ${props.map((id) => (byId(state.properties, id) || NO_PROP).name).join(', ')} on Landlord Hub.\n\nOpen the link below and sign in with your number, ${LH.prettyPhone(phone)}:\n\n${appBase()}?invited=1\n\nThe Management`;
      setSheet(`${sheetHead(`${first(c.name)} has been added`)}<p class="muted">${syncOn() ? `Tell ${esc(first(c.name))} how to sign in.` : `${esc(first(c.name))} can sign in once your records are online (More, then Your records online).`}</p>
        <a class="btn primary block lg mt" href="${LH.waLink(phone, msg)}" target="_blank" rel="noopener">${icon('chat', 'sm')}Send by WhatsApp</a>
        <a class="btn block mt-s" href="${LH.smsLink(phone, msg)}">${icon('sms', 'sm')}Send by SMS</a>
        <button class="btn ghost block mt-s" data-action="closeSheet">Done</button>`);
    },
    newRequest: (f) => {
      state.requests.push({ id: LH.uid('r'), tenantId: session.id, category: f.get('category'), text: f.get('text').trim().slice(0, 1000), status: 'open', date: iso(T()) });
      save(); closeSheet(); render(); toast(`Sent to ${first(state.landlord.name)}`);
    },
  };

  /* ---------- Live inputs ---------- */
  const inputs = {
    payPaste: (el) => { const pg = payPages[el.closest('form').dataset.code]; const box = document.getElementById('pay-read'); if (box) box.innerHTML = payReadHTML(el.value, pg && pg.data); },
    payCheck: (el) => { const p = byId(state.payments, el.dataset.id), box = document.getElementById('pay-check'); if (p && box) box.innerHTML = payCheckHTML(p, el.value); },
    roomCount: (el) => { roomRows(el.closest('form')); },
    roomEvery: (el) => {
      const form = el.closest('form'), n = Math.round(Number(el.value));
      form.querySelector('#room-every-said').textContent = n >= 1 && n <= 12 ? (n === 1 ? 'month' : `${n} months`) : 'Choose 1 to 12 months';
      form.querySelectorAll('[data-action="roomEveryPick"]').forEach((c) => c.classList.toggle('active', Number(c.dataset.v) === n));
    },
    roomSpaces: (el) => { const r = el.closest('.room-row'); if (r) r.dataset.touched = '1'; },
    remindMode: (el) => { const form = el.closest('form'), own = form.querySelector('[name=remindMode]:checked').value === 'own'; form.querySelector('#remind-own').hidden = !own; form.querySelector('#remind-usual').hidden = own; },
    whoMoves: (el) => {
      const form = el.closest('form'), back = form.querySelector('[name=who]:checked').value === 'returning';
      form.querySelector('#new-person').hidden = back;
      form.querySelectorAll('#new-person input').forEach((x) => { x.disabled = back; });
      const rf = form.querySelector('#returning-field'); rf.hidden = !back; form.returning.disabled = !back;
    },
    rentPreview: (el) => {
      const form = el.closest('form'); if (!form || form.dataset.form !== 'editProperty') return;
      const f = new FormData(form), mode = f.get('mode') || 'keep';
      const box = form.querySelector('#rent-fields'); if (box) box.hidden = mode === 'keep';
      const lab = form.querySelector('#rent-val-label'), pre = form.querySelector('#rent-val-prefix');
      if (lab) lab.textContent = { add: 'How much more, in kwacha?', pct: 'By what percentage?', set: `New rent for each, per ${form.querySelector('[name=from]').options[0].text.startsWith('Term') ? 'term' : 'month'}` }[mode] || '';
      if (pre) pre.textContent = mode === 'pct' ? '%' : 'K';
      const out = form.querySelector('#rent-preview'); if (!out) return;
      const p = byId(state.properties, f.get('pid'));
      const units = state.units.filter((u) => u.propertyId === p.id);
      const serviceGiven = String(f.get('service') || '').trim() !== '';
      if ((mode === 'keep' && !serviceGiven) || rentChangeProblem(f)) { out.innerHTML = ''; return; }
      const rows = units.map((u) => ({ u, r: plannedRate(u, f) })).filter((x) => x.r.rent !== x.r.cur.rent || x.r.service !== x.r.cur.service);
      out.innerHTML = rows.length ? `<div class="label">From ${esc(fmtDate(parse(f.get('from'))))}</div>${rows.slice(0, 8).map(({ u, r }) => `<div class="between small"><span>${esc(u.label)}</span><span class="num">${money(r.cur.rent)} → <strong>${money(r.rent)}</strong>${r.service !== r.cur.service ? ` · service ${money(r.service)}` : ''}</span></div>`).join('')}${rows.length > 8 ? `<div class="small muted">and ${rows.length - 8} more</div>` : ''}` : '<div class="small muted">Nothing changes.</div>';
    },
    promiseDate: (el) => {
      const form = el.closest('form'); if (!form || !el.value) return;
      const t = byId(state.tenants, form.tenant.value);
      form.promise.value = el.value;
      form.text.value = `I'll pay ${money(acct(t).balance)} on ${LH.fmtLong(parse(el.value))}.`;
      form.querySelectorAll('[data-action="pickPromise"]').forEach((c) => c.classList.remove('active'));
    },
    pickAll: (el) => { const form = el.closest('form'); form.querySelectorAll('input[name=to]').forEach((b) => { b.checked = el.checked; }); syncPicks(form); },
    pickOne: (el) => syncPicks(el.closest('form')),
    remindTick: (el) => syncRemindPicks(el.closest('form')),
    // Add property: show the fields for the kind chosen.
    propKind: (el) => {
      const form = el.closest('form'), kind = form.querySelector('[name=kind]:checked').value, boarding = kind === 'boarding';
      form.name.placeholder = kind === 'shops' ? 'e.g. Cairo Road Shops' : kind === 'boarding' ? 'e.g. Mutende Student Lodge' : 'e.g. Chelstone Flats';
      const next = form.querySelector('#prop-next'), help = form.querySelector('#prop-next-help');
      if (next) next.textContent = kind === 'flats' ? 'Save and add flats or houses' : kind === 'shops' ? 'Save and add shops' : 'Save and add rooms';
      if (help) help.textContent = kind === 'flats' ? "Next you'll say how many flats or houses it has, their rent and how often tenants pay."
        : kind === 'shops' ? "Next you'll say how many shops it has, their rent and how often tenants pay."
        : "Next you'll say how many rooms it has and how many people each room takes.";
    },
    // Number of houses changed: add or remove rows, keeping what was already typed.
    houseCount: (el) => {
      const n = Math.round(Number(el.value)); if (!(n >= 1 && n <= 20)) return;
      const form = el.closest('form'), list = form.querySelector('#house-list');
      const keep = [...list.querySelectorAll('.house-row')].map((r) => ({ name: r.querySelector('[name=houseName]').value, beds: r.querySelector('[name=houseBeds]').value }));
      list.innerHTML = houseRows(n, keep);
      inputs.houseBeds(el);
      if (!form.sameBedRent.checked) houseRentRows(form);
    },
    // "Same rent for all of them": one rent box, or one row per flat, house or shop.
    sameRent: (el) => {
      const form = el.closest('form'), same = el.checked;
      form.querySelector('#rent-each').hidden = !same;
      form.querySelector('#unit-rents-field').hidden = same;
      if (!same) unitRentRows(form);
      form.querySelectorAll('#unit-rents input').forEach((x) => { x.disabled = same; });
    },
    unitCount: (el) => { const form = el.closest('form'); if (form.sameRent && !form.sameRent.checked && el.name === 'count') unitRentRows(form); },
    sameBedRent: (el) => {
      const form = el.closest('form'), same = el.checked;
      form.querySelector('#bed-rent-each').hidden = !same;
      form.querySelector('#house-rents-field').hidden = same;
      if (!same) houseRentRows(form);
      form.querySelectorAll('#house-rents input').forEach((x) => { x.disabled = same; });
    },
    houseRentsSync: (el) => { const form = el.closest('form'); if (form.sameBedRent && !form.sameBedRent.checked && el.name === 'houseName') houseRentRows(form); },
    houseBeds: (el) => {
      const form = el.closest('form');
      form.querySelector('#house-total').innerHTML = houseTotal([...form.querySelectorAll('[name=houseBeds]')].map((b) => b.value));
    },
    pickHouse: (el) => { el.closest('form').querySelector('#new-house').hidden = el.value !== '__new'; },
    every: (el) => {
      const form = el.closest('form');
      form.querySelector('#every-said').textContent = everySaid(el.value, form.querySelector('[name=unit]').value);
      form.querySelectorAll('[data-action=setEvery]').forEach((c) => c.classList.toggle('active', c.dataset.v === String(Number(el.value))));
    },
    tenantUnit: (el) => {
      const form = el.closest('form'), u = placeUnit(el.value), term = u && u.period === 'term';
      form.querySelector('#every-field').hidden = term; form.querySelector('#term-note').hidden = !term;
      const idEl = form.querySelector('[name=id]'), t = idEl ? byId(state.tenants, idEl.value) : null;
      form.querySelector('#place-help').textContent = String(el.value).startsWith('h:') ? placeHelp(el.value, t) : '';
      inputs.every(form.querySelector('[name=every]'));
    },
    dueDay: (el) => {
      const form = el.closest('form');
      form.querySelector('#due-said').textContent = dueSaid(el.value);
      form.querySelectorAll('[data-action=setDueDay]').forEach((c) => c.classList.toggle('active', c.dataset.v === String(Number(el.value))));
    },
    receiptQuery: (el) => { ui.rq = el.value; document.getElementById('rq-result').innerHTML = receiptCheckHTML(el.value); },
    receiptPrint: (el) => {
      ui.rp = el.value;
      const f = LH.findReceipt(state, ui.rq || '');
      if (f) document.getElementById('rp-result').innerHTML = printCheckHTML(f.payment, el.value);
    },
    tenantSearch: (el) => {
      ui.tenantQuery = el.value;
      const all = activeTenants().map((t) => ({ t, a: acct(t) }));
      const f = ui.tenantFilter;
      const list = f === 'all' ? all : all.filter((s) => f === 'late' ? (s.a.status === 'overdue' || (s.a.status === 'partial' && s.a.daysLate > 0)) : s.a.status === f);
      document.getElementById('tenant-list').innerHTML = tenantListHTML(list);
    },
    payTenant: (el) => {
      const t = byId(state.tenants, el.value);
      const amt = el.form.querySelector('[name=amount]');
      if (t) { const a = acct(t); amt.value = a.balance > 0 ? a.balance : a.per; }
      document.getElementById('pay-quick').innerHTML = quickAmounts(t, amt.value);
      document.getElementById('pay-help').textContent = payHelp(t, amt.value);
    },
    payAmount: (el) => {
      const t = byId(state.tenants, el.form.querySelector('[name=tenant]').value);
      el.form.querySelectorAll('.quick .chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.v) === Number(el.value)));
      document.getElementById('pay-help').textContent = payHelp(t, el.value);
    },
    phoneNet: (el) => {
      const n = LH.network(el.value);
      const h = document.getElementById('net-help');
      h.innerHTML = n ? `<span class="net ${n}">${n}</span> Payments from this line are matched to them.` : 'Type all the numbers, like 96 123 4567.';
    },
  };

  /* ---------- Records nobody can edit ----------
     Every payment, notice and document carries a fingerprint of its contents (docs.js). */
  function sealLine(kind, rec) {
    const r = kind === 'document' ? (LH.checkDocument(rec) && (!rec.signed || LH.checkSignature(rec)) ? 'ok' : 'changed') : LH.checkSeal(kind, rec);
    if (r === 'none') return '';
    return r === 'ok' ? `<div class="seal">${icon('shield', 'sm')}<span>Unchanged since it was saved · <span class="num">${LH.shortPrint(rec.seal || rec.hash)}</span></span></div>`
      : `<div class="seal bad">${icon('info', 'sm')}<span>This record doesn't match its fingerprint, so it was changed after it was saved. Don't rely on it.</span></div>`;
  }
  function fixPaymentSheet(id) {
    const p = byId(state.payments, id);
    if (!p || session.role !== 'landlord' || p.status !== 'confirmed' || p.kind === 'correction' || LH.correctionOf(state, p.id)) return;
    const methods = ['Cash', 'MTN MoMo', 'Airtel Money', 'Zamtel Kwacha', 'Bank transfer'];
    openSheet(`${sheetHead('Fix a mistake')}
      <p class="small muted" style="margin:-4px 0 14px">Receipt ${esc(p.receipt || '')} stays in your records, marked as corrected. A correcting entry is added next to it.</p>
      <form data-form="fixPayment" autocomplete="off"><input type="hidden" name="id" value="${esc(p.id)}">
        <div class="field"><span class="label">What went wrong?</span><div class="seg">
          <label><input type="radio" name="what" value="details" data-input="fixWhat" checked><span>Wrong details</span></label>
          <label><input type="radio" name="what" value="void" data-input="fixWhat"><span>Money never came</span></label></div></div>
        <div id="fix-details">
          <label class="field"><span class="label">Right tenant</span><select class="input" name="tenant">${state.tenants.map((t) => `<option value="${esc(t.id)}" ${t.id === p.tenantId ? 'selected' : ''}>${esc(t.name)}${t.ended ? ' (past)' : ''}</option>`).join('')}</select></label>
          <label class="field"><span class="label">Right amount</span><div class="input-group"><span class="prefix">K</span><input class="input" name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" value="${p.amount}" required></div></label>
          <label class="field"><span class="label">Date paid</span><input class="input" name="date" type="date" value="${esc(p.date)}" max="${iso(T())}" required></label>
          <label class="field"><span class="label">Paid by</span><select class="input" name="method">${[...new Set([p.method, ...methods])].map((m) => `<option ${m === p.method ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        </div>
        <label class="field"><span class="label">Reason</span><input class="input" name="reason" required maxlength="200" placeholder="e.g. Typed K5,000 instead of K500"></label>
        <button class="btn primary block lg" type="submit">Save the correction</button>
      </form>`);
  }
  function correctionSheet(p) {
    const o = byId(state.payments, p.corrects), n = state.payments.find((x) => x.replaces === p.corrects);
    openSheet(`${sheetHead('Correction')}
      <div class="card pad"><dl class="kv">
        <dt>Corrects receipt</dt><dd>${esc(String(p.receipt || '').replace(/-C$/, ''))}</dd>
        <dt>Taken back off</dt><dd>${money(-p.amount)}</dd>
        <dt>Reason</dt><dd>${esc(p.reason || '')}</dd>
        <dt>Corrected</dt><dd>${p.at ? LH.stampTime(p.at) : ''}</dd>
        <dt>By</dt><dd>${esc(p.byName || '')}</dd>
      </dl>${sealLine('payment', p)}</div>
      <div class="btn-row mt">${o ? `<button class="btn" data-action="receipt" data-id="${esc(o.id)}">First receipt</button>` : ''}${n ? `<button class="btn" data-action="receipt" data-id="${esc(n.id)}">New receipt</button>` : ''}</div>`);
  }

  /* ---------- Proof of delivery ----------
     One line is added each time something happens to a notice or document, and lines are never changed.
     The app only knows what it can see: a tenant's own app reports "reached" and "opened" by itself, but
     WhatsApp and SMS tell the app nothing, so there the landlord marks what their phone shows (the ticks). */
  const deliveries = () => (state.deliveries = state.deliveries || []);
  const DELIVERY = { sent: 'Put in the app', handed: 'Opened to send', marked_sent: 'You marked it sent', marked_delivered: 'You marked it delivered', marked_opened: 'You marked it read', marked_failed: 'You marked it not delivered', delivered: 'Reached their phone', opened: 'Opened by them' };
  const DELIVERY_BY = { app: 'app', whatsapp: 'WhatsApp', sms: 'SMS', pdf: 'PDF shared' };
  function logDelivery(kind, ref, t, channel, event, id) {
    if (!t || (id && deliveries().some((x) => x.id === id))) return false;
    deliveries().push({ id: id || LH.uid('dl'), kind, ref, tenantId: t.id, propertyId: unitOf(t).propertyId || '', channel, phone: LH.cleanPhone(t.phone), event, date: iso(T()), at: Date.now() });
    return true;
  }
  // On the tenant's phone: notices that have arrived (only ones written since this was added).
  function noteArrivals() {
    if (!session || session.role !== 'tenant') return;
    const t = myTenant(); if (!t) return;
    const n = myNotices(t).filter((x) => x.at && x.channels.includes('app')).filter((x) => logDelivery('notice', x.id, t, 'app', 'delivered', `dl-${x.id}-${t.id}-d`)).length;
    if (n) save();
  }
  function deliveryHTML(ref, t) {
    const list = deliveries().filter((x) => x.ref === ref && x.tenantId === t.id).sort((a, b) => a.at - b.at);
    const out = [...new Set(list.filter((x) => x.event === 'handed').map((x) => x.channel))];
    return `<div class="proof"><div class="between"><strong>${esc(t.name)}</strong>${out.length ? `<button class="link-btn" data-action="markDelivery" data-ref="${esc(ref)}" data-id="${esc(t.id)}" data-ch="${esc(out[out.length - 1])}">Update</button>` : ''}</div>
      ${list.map((x) => `<div class="proof-line">${icon(/opened$/.test(x.event) || /delivered$/.test(x.event) ? 'check' : 'send', 'sm')}<span>${DELIVERY[x.event] || ''}${x.event === 'sent' ? '' : ` · ${DELIVERY_BY[x.channel] || ''}`}<br><span class="faint num">${LH.stampTime(x.at)} · ${LH.prettyPhone(x.phone)}</span></span></div>`).join('') || '<div class="small muted">Nothing sent yet.</div>'}</div>`;
  }

  /* ---------- Documents ----------
     The landlord picks a template, the app fills it in, they check it and choose how to sign it: with a
     one-time code and their PIN, or on paper. A saved document is never edited: a new version replaces it. */
  const documents = () => (state.documents = state.documents || []);
  const docStatus = (d) => (d.status === 'cancelled' ? ['', documents().some((x) => x.replaces === d.id) ? 'Replaced' : 'Cancelled'] : documents().some((x) => x.replaces === d.id && x.status === 'signed') ? ['', 'Replaced'] : d.status === 'signed' ? ['paid', 'Signed'] : ['partial', 'Awaiting signed copy']);
  // Sent means it went to the tenant (the delivery log says so). Until then a document can still be edited, unless it was signed by hand.
  const docWasSent = (d) => (state.deliveries || []).some((x) => x.ref === d.id);
  const canEditDoc = (d) => !docWasSent(d) && (d.status === 'awaiting' || (d.status === 'signed' && d.signed.how === 'otp')) && !documents().some((x) => x.replaces === d.id && x.status !== 'cancelled');
  /* Drafts: not documents yet, so they have no fingerprint and can be changed freely. Kept on this phone only. */
  const DRAFTS = 'landlordhub.docdrafts', draftOwner = () => (session && session.uid) || 'demo';
  const allDrafts = () => { try { return JSON.parse(localStorage.getItem(DRAFTS)) || {}; } catch (e) { return {}; } };
  const docDrafts = () => (allDrafts()[draftOwner()] || []).filter((x) => byId(state.tenants, x.tenantId) && LH.docType(x.type));
  const putDrafts = (list) => { try { localStorage.setItem(DRAFTS, JSON.stringify({ ...allDrafts(), [draftOwner()]: list })); return true; } catch (e) { toast("There's no room on this phone to keep the draft"); return false; } };
  const dropDraft = (id) => putDrafts(docDrafts().filter((x) => x.id !== id));
  function keepDraft() {
    if (!draft || !(draft.fields || draft.body)) return true;
    const { id, tenantId, type, fields, title, body, witness, replaces } = draft;
    return putDrafts([{ id, tenantId, type, fields, title, body, witness, replaces, at: Date.now() }, ...docDrafts().filter((x) => x.id !== id)]);
  }
  const draftRow = (x, named) => `<button class="row" data-action="docDraft" data-id="${esc(x.id)}"><span class="tile neutral">${icon('edit')}</span><div class="grow"><div class="title">${esc(x.title || LH.docType(x.type).name)}</div><div class="meta">${named ? esc(tenantName(x.tenantId)) + ' · ' : ''}Changed ${fmtDate(new Date(x.at))}</div><div class="mt-s"><span class="pill">Draft</span></div></div>${icon('chev', 'chev')}</button>`;
  const awaitingDocs = () => documents().filter((d) => d.status === 'awaiting');
  const docRow = (d, named) => { const [tone, label] = docStatus(d); return `<a class="row" href="#/document/${esc(d.id)}"><span class="tile">${icon('file')}</span><div class="grow"><div class="title">${esc(d.title)}</div><div class="meta">${named ? esc(d.to.name) + ' · ' : ''}${fmtDate(parse(d.date))}</div><div class="mt-s"><span class="pill ${tone}">${label}</span></div></div>${icon('chev', 'chev')}</a>`; };
  const newestDocs = (list) => [...list].sort((a, b) => b.createdAt - a.createdAt);

  L.documents = function (tid) {
    const t = tid && byId(state.tenants, tid), all = newestDocs(documents().filter((d) => !t || d.tenantId === t.id));
    const wait = all.filter((d) => d.status === 'awaiting'), rest = all.filter((d) => d.status !== 'awaiting'), drafts = docDrafts().filter((d) => !t || d.tenantId === t.id);
    return `${head('Documents', { back: t ? 'tenant/' + t.id : 'more', sub: t ? esc(t.name) : 'Letters, agreements and receipts you can rely on', action: `<button class="btn primary sm" data-action="docNew" data-id="${esc(t ? t.id : '')}">${icon('plus', 'sm')}New</button>` })}
      ${drafts.length ? `<section class="section"><div class="section-head"><h2>Drafts</h2></div><div class="list">${drafts.map((d) => draftRow(d, !t)).join('')}</div></section>` : ''}
      ${wait.length ? `<section class="section"><div class="section-head"><h2>Awaiting signed copy</h2></div><div class="list">${wait.map((d) => docRow(d, !t)).join('')}</div></section>` : ''}
      ${rest.length || !(wait.length || drafts.length) ? `<section class="section">${wait.length || drafts.length ? '<div class="section-head"><h2>Finished</h2></div>' : ''}<div class="list">${rest.map((d) => docRow(d, !t)).join('') || `<div class="empty">${icon('file')}<div class="mt-s">No documents yet. Tap New to make a tenancy agreement, demand letter, statement and more.</div></div>`}</div></section>` : ''}`;
  };

  function docBodyHTML(b) {
    if (b.p != null) return `<p>${esc(b.p)}</p>`;
    if (b.h != null) return `<h3>${esc(b.h)}</h3>`;
    if (b.list) return `<ul>${b.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    if (b.kv) return `<table class="r-table">${b.kv.map((r) => `<tr><th scope="row">${esc(r.k)}</th><td>${esc(r.v)}</td></tr>`).join('')}</table>`;
    if (b.table) { const r = b.table.right || [], cl = (i) => (r.includes(i) ? ' class="r"' : ''); return `<div class="table-wrap"><table class="paper-t"><thead><tr>${b.table.head.map((h, i) => `<th${cl(i)}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.table.rows.map((x) => `<tr>${x.c.map((v, i) => `<td${cl(i)}>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
    return '';
  }
  function docPaper(d, draft) {
    const lines = [['Landlord', d.from.name], ...(d.parties.includes('tenant') ? [['Tenant', d.to.name]] : []), ...(d.witness ? [['Witness', d.witness.name]] : [])];
    return `<article class="receipt doc paper" aria-label="${esc(d.title)}">
      <header class="paper-head"><div class="paper-from">${esc(d.from.business || d.from.name)}</div><div>${d.from.business ? esc(d.from.name) + ' · ' : ''}<span class="num">${esc(d.from.phone)}</span></div></header>
      <h2>${esc(d.title)}</h2><div class="r-date">${LH.fmtFormal(parse(d.date))}${draft ? '' : ` · ${esc(d.id)}`}</div>
      <p><strong>${esc(d.to.name)}</strong><br>${esc(d.to.place)}</p>
      ${d.body.map(docBodyHTML).join('')}
      ${draft ? '' : d.mode === 'otp' && d.signed ? `<div class="paper-signed"><strong>Signed electronically by ${esc(d.signed.by)}</strong><br>${LH.stampTime(d.signed.at)}, with a one-time code sent to <span class="num">${esc(d.signed.phone)}</span> and the app PIN.${d.signed.demo ? '<br><strong class="sample">Sample: signed in the demo. Not a real signature.</strong>' : ''}</div>`
        : `<div class="paper-lines">${lines.map(([r, n]) => `<div><i></i>${r}: ${esc(n)}</div>`).join('')}</div>`}
    </article>`;
  }

  L.document = function (id) {
    const d = byId(documents(), id); if (!d) return `${head('Document not found', { back: 'documents' })}<div class="empty">It may not have reached this phone yet.</div>`;
    const t = byId(state.tenants, d.tenantId), [tone, label] = docStatus(d), wait = d.status === 'awaiting', done = d.status === 'signed';
    const old = d.replaces && byId(documents(), d.replaces), next = documents().find((x) => x.replaces === d.id && x.status !== 'cancelled');
    return `${head(d.title, { back: t ? 'documents/' + t.id : 'documents', sub: `<span class="pill ${tone}">${label}</span>` })}
      ${wait ? `<div class="card pad"><strong>Waiting for the signed copy</strong><ol class="steps"><li>Save the PDF and print it.</li><li>${d.parties.includes('tenant') ? `You and ${esc(first(d.to.name))}` : 'You'}${d.witness ? `, and ${esc(d.witness.name)} as witness,` : ''} sign it by hand.</li><li>Take a photo of every page and add it here.</li></ol>
        <button class="btn primary block lg mt" data-action="docPdf" data-id="${esc(d.id)}">${icon('download', 'sm')}Save the PDF</button>
        <button class="btn block mt-s" data-action="docUpload" data-id="${esc(d.id)}">${icon('camera', 'sm')}Add the signed copy</button></div>` : ''}
      ${next ? `<div class="banner">${icon('info', 'sm')}<span>A newer version was made on ${fmtDate(parse(next.date))}. <a href="#/document/${esc(next.id)}">Open it</a></span></div>` : ''}
      ${old ? `<div class="banner">${icon('info', 'sm')}<span>This replaces an earlier version. <a href="#/document/${esc(old.id)}">See it</a></span></div>` : ''}
      ${canEditDoc(d) && t ? `<button class="btn block mt" data-action="docReplace" data-id="${esc(d.id)}">${icon('edit', 'sm')}Edit</button><p class="small muted mt-s" style="text-align:center">You can edit it until you send it. ${wait ? 'If you already printed it, print the new one.' : 'You sign again after editing.'}</p>` : ''}
      <div class="mt">${docPaper(d)}</div>
      ${sealLine('document', d)}
      ${done ? `<div class="btn-row mt"><button class="btn primary" data-action="docSend" data-id="${esc(d.id)}">${icon('send', 'sm')}Send</button><button class="btn" data-action="docPdf" data-id="${esc(d.id)}">${icon('download', 'sm')}Save PDF</button></div>` : ''}
      ${done && d.signed.files && d.signed.files.length ? `<section class="section"><div class="section-head"><h2>Signed copy</h2></div><div class="list">${d.signed.files.map((f, i) => `<button class="row" data-action="docFile" data-id="${esc(d.id)}" data-i="${i}"><span class="tile">${icon(f.mime === 'application/pdf' ? 'file' : 'camera')}</span><div class="grow"><div class="title">${f.mime === 'application/pdf' ? 'Scanned PDF' : `Page ${i + 1}`}</div><div class="meta">Locked ${LH.stampTime(d.signed.at)}</div></div>${icon('chev', 'chev')}</button>`).join('')}</div></section>` : ''}
      ${done && t ? `<section class="section"><div class="section-head"><h2>Proof of delivery</h2></div><div class="card pad">${deliveryHTML(d.id, t)}</div></section>` : ''}
      <section class="section"><div class="section-head"><h2>Details</h2></div><div class="card pad"><dl class="kv">
        <dt>Document ID</dt><dd class="num">${esc(d.id)}</dd><dt>Made</dt><dd>${LH.stampTime(d.createdAt)}</dd>
        ${done ? `<dt>Signed by</dt><dd>${esc(d.signed.by)}</dd><dt>How</dt><dd>${d.signed.how === 'otp' ? 'One-time code and PIN' : 'On paper'}</dd>` : ''}
        ${d.witness ? `<dt>Witness</dt><dd>${esc(d.witness.name)}${d.witness.phone ? '<br>' + esc(d.witness.phone) : ''}${d.witness.address ? '<br>' + esc(d.witness.address) : ''}</dd>` : ''}
        <dt>Kept</dt><dd>${syncOn() ? 'Online and on this phone' : 'Only on this phone'}</dd></dl>
        ${syncOn() ? '' : '<div class="small muted mt-s">If this phone is lost, so is the document. Turn on “Your records online” under More to keep a copy online.</div>'}</div></section>
      ${d.status !== 'cancelled' && t && !next && (wait || !canEditDoc(d)) ? `<section class="section"><div class="list">${canEditDoc(d) ? '' : `<button class="row" data-action="docReplace" data-id="${esc(d.id)}"><span class="tile neutral">${icon('copy')}</span><div class="grow"><div class="title">Make a new version</div><div class="meta">${docWasSent(d) ? 'This one was sent, so it is locked' : 'This one is signed by hand, so it is locked'}</div></div>${icon('chev', 'chev')}</button>`}
        ${wait ? `<button class="row" data-action="docCancel" data-id="${esc(d.id)}"><span class="tile neutral">${icon('x')}</span><div class="grow"><div class="title">Cancel this document</div><div class="meta">It won't be signed</div></div></button>` : ''}</div></section>` : ''}`;
  };

  /* Making one: tenant → template → answers → check → sign. `draft` holds it until it is saved. */
  let draft = null;
  function docTenantSheet() {
    const row = (t) => `<button class="row" data-action="docFor" data-id="${esc(t.id)}"><span class="avatar">${initials(t.name)}</span><div class="grow"><div class="title">${esc(t.name)}</div><div class="meta">${esc(where(t))}</div></div>${icon('chev', 'chev')}</button>`;
    const past = pastTenants();
    openSheet(`${sheetHead('Who is it for?')}<div class="list">${activeTenants().map(row).join('') || '<div class="empty">Add a tenant first.</div>'}</div>${past.length ? `<div class="section-head mt"><h2>Past tenants</h2></div><div class="list">${past.map(row).join('')}</div>` : ''}`);
  }
  function docTypeSheet(tid) {
    const t = byId(state.tenants, tid); if (!t) return docTenantSheet();
    draft = { tenantId: t.id };
    openSheet(`${sheetHead('New document')}<p class="small muted" style="margin:-4px 0 4px">For ${esc(t.name)}, ${esc(where(t))}</p>
      ${LH.DOC_GROUPS.map(([g, name]) => `<div class="section-head mt"><h2>${name}</h2></div><div class="list">${LH.DOCS.filter((x) => x.group === g).map((x) => `<button class="row" data-action="docType" data-type="${x.id}"><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta">${x.sign === 'both' ? 'You and the tenant sign on paper' : 'You sign, in the app or on paper'}</div></div>${icon('chev', 'chev')}</button>`).join('')}</div>`).join('')}`);
  }
  function docFormSheet() {
    const type = LH.docType(draft.type), t = byId(state.tenants, draft.tenantId), c = LH.docContext(state, t, T()), stop = type.needs && type.needs(c);
    if (stop) return openSheet(`${sheetHead(type.name)}<p class="muted">${esc(stop)}</p><button class="btn block mt" data-action="docFor" data-id="${esc(t.id)}">Choose another document</button>`);
    const box = (x) => {
      const v = draft.fields && draft.fields[x.k] != null ? draft.fields[x.k] : x.def, at = `name="${x.k}" ${x.opt ? '' : 'required'} ${x.ph ? `placeholder="${esc(x.ph)}"` : ''}`;
      const inp = x.type === 'area' ? `<textarea class="input" ${at} maxlength="2000" rows="3" style="min-height:96px">${esc(v)}</textarea>`
        : x.type === 'select' ? `<select class="input" ${at}>${x.options.map((o) => (Array.isArray(o) ? o : [o, o])).map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : x.type === 'money' ? `<div class="input-group"><span class="prefix">K</span><input class="input" ${at} type="number" inputmode="decimal" step="0.01" min="${x.min ? '0.01' : '0'}" value="${esc(v)}"></div>`
        : x.type === 'number' ? `<input class="input" ${at} type="number" inputmode="numeric" min="${x.min || 0}" ${x.max ? `max="${x.max}"` : ''} value="${esc(v)}">`
        : `<input class="input" ${at} type="${x.type === 'date' ? 'date' : 'text'}" ${x.last ? `max="${x.last}"` : ''} maxlength="200" value="${esc(v)}">`;
      return `<label class="field"><span class="label">${esc(x.label)}${x.opt ? ' <span class="faint" style="font-weight:400">(optional)</span>' : ''}</span>${inp}</label>`;
    };
    openSheet(`${sheetHead(type.name)}<p class="small muted" style="margin:-4px 0 14px">For ${esc(t.name)}. Filled in from your records: change anything that isn't right.</p>
      ${draft.body ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>You edited the wording. If you change anything here, the document is written again and those edits are lost.</span></div>` : ''}
      ${type.hint ? `<div class="banner warn" style="margin:0 0 14px">${icon('info', 'sm')}<span>${esc(type.hint)}</span></div>` : ''}
      <form data-form="docFields" novalidate autocomplete="off">${type.fields(c).map(box).join('')}<button class="btn primary block lg" type="submit">Check the document</button></form>`);
  }
  const draftDoc = (mode, witness) => LH.makeDocument(state, { id: draft.id, type: draft.type, fields: draft.fields, title: draft.title, body: draft.body, tenant: byId(state.tenants, draft.tenantId), mode, witness, replaces: draft.replaces });
  function docReviewSheet() {
    const type = LH.docType(draft.type), both = type.sign === 'both', w = draft.witness || {};
    const stop = type.needs && type.needs(LH.docContext(state, byId(state.tenants, draft.tenantId), T()));
    if (stop) return openSheet(`${sheetHead(type.name)}<p class="muted">${esc(stop)}</p><button class="btn ghost block mt" data-action="docDraftDrop" data-id="${esc(draft.id)}">Delete this draft</button>`);
    keepDraft();
    openSheet(`${sheetHead('Check it, then sign')}<p class="small muted" style="margin:-4px 0 14px">Saved as a draft. You can edit it until you send it.</p>${docPaper(draftDoc('print', null), true)}
      <div class="btn-row mt"><button class="btn" data-action="docWords">Edit wording</button><button class="btn" data-action="docEdit">${draft.fields ? 'Edit details' : 'Fill in again'}</button></div>
      <form data-form="docSign" autocomplete="off">
        <details class="pay-manual" ${w.name ? 'open' : ''}><summary>Add a witness</summary>
          <label class="field"><span class="label">Witness's name</span><input class="input" name="wname" maxlength="80" value="${esc(w.name || '')}"></label>
          <label class="field"><span class="label">Phone <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="wphone" type="tel" inputmode="tel" maxlength="20" value="${esc(w.phone || '')}"></label>
          <label class="field"><span class="label">Address <span class="faint" style="font-weight:400">(optional)</span></span><input class="input" name="waddress" maxlength="120" value="${esc(w.address || '')}"></label>
          <div class="help">A witness signs by hand, so choose “Print and sign”.</div></details>
        ${both ? '' : `<button class="btn primary block lg" type="button" data-action="docOtp">${icon('key', 'sm')}Sign in the app</button><div class="small muted mt-s" style="text-align:center">With a code sent to your phone, and your PIN</div>`}
        <button class="btn${both ? ' primary lg' : ' mt'} block" type="button" data-action="docPrint">${icon('file', 'sm')}Print and sign</button>
        ${both ? `<div class="small muted mt-s" style="text-align:center">You and ${esc(first(byId(state.tenants, draft.tenantId).name))} both sign this one, on paper</div>` : ''}
      </form>
      <div class="btn-row mt"><button class="btn ghost" data-action="docLater">Finish later</button><button class="btn ghost" data-action="docDraftDrop" data-id="${esc(draft.id)}">Delete this draft</button></div>`);
  }
  /* Editing the words themselves: every heading, paragraph, list and box. A statement's table stays as the records have it. */
  function docWordsSheet(focus) {
    const b = draft.edit, area = (i, v, label, n) => `<textarea class="input" name="b${i}" aria-label="${label}" maxlength="${n}" rows="${Math.min(9, Math.max(2, Math.ceil(v.length / 38) + (v.match(/\n/g) || []).length))}">${esc(v)}</textarea>`;
    const part = (x, i) => {
      const fixed = x.table && draft.type === 'statement';
      const inner = x.p != null ? area(i, x.p, 'Paragraph', 4000)
        : x.h != null ? `<input class="input doc-edit-h" name="b${i}" aria-label="Heading" maxlength="200" value="${esc(x.h)}">`
        : x.list ? `${area(i, x.list.join('\n'), 'List', 8000)}<span class="help">One point on each line.</span>`
        : x.kv ? x.kv.map((r, j) => `<div class="doc-edit-kv"><input class="input" name="b${i}k${j}" aria-label="Label" maxlength="100" value="${esc(r.k)}"><textarea class="input" name="b${i}v${j}" aria-label="${esc(r.k)}" maxlength="500" rows="${Math.min(4, Math.ceil(r.v.length / 22) || 1)}">${esc(r.v)}</textarea></div>`).join('')
        : fixed ? '<div class="small muted">The table of payments comes from your records, so it can\'t be typed over. To change it, fix the payment itself.</div>'
        : x.table.rows.map((r, j) => `<div class="doc-edit-kv">${r.c.map((v, k) => `<input class="input" name="b${i}r${j}c${k}" aria-label="${esc(x.table.head[k] || '')}" maxlength="500" value="${esc(v)}">`).join('')}</div>`).join('');
      return `<div class="doc-edit" data-part="${i}">${inner}<div class="doc-edit-tools"><button type="button" class="link-btn" data-action="docPartAdd" data-i="${i}">Add a paragraph below</button>${fixed ? '' : `<button type="button" class="link-btn" data-action="docPartDrop" data-i="${i}">Remove</button>`}</div></div>`;
    };
    const keep = sheetRoot.querySelector('form[data-form="docWords"]'), box = keep && keep.closest('.sheet'), at = box ? box.scrollTop : 0;
    (keep ? setSheet : openSheet)(`${sheetHead('Edit the wording')}<p class="small muted" style="margin:-4px 0 14px">Names, addresses and signature lines come from your records and are added for you.</p>
      <form data-form="docWords" novalidate autocomplete="off">
        <label class="field"><span class="label">Title</span><input class="input" name="title" maxlength="100" value="${esc(draft.editTitle)}"></label>
        ${b.map(part).join('')}${b.length ? '' : '<button type="button" class="btn block" data-action="docPartAdd" data-i="-1">Add a paragraph</button>'}
        <button class="btn primary block lg mt" type="submit">Save the wording</button></form>
      <button class="btn ghost block mt-s" data-action="docReview">Back without saving</button>`);
    if (keep) { const s = sheetRoot.querySelector('form[data-form="docWords"]').closest('.sheet'); if (s) s.scrollTop = at; }
    if (focus != null) { const el = sheetRoot.querySelector(`[name="b${focus}"]`); if (el) el.focus(); }
  }
  function readWords() {
    const form = sheetRoot.querySelector('form[data-form="docWords"]'); if (!form || !draft || !draft.edit) return false;
    const f = new FormData(form), g = (k) => String(f.get(k) || '');
    draft.editTitle = g('title');
    draft.edit = draft.edit.map((x, i) => (x.p != null ? { p: g('b' + i) } : x.h != null ? { h: g('b' + i) } : x.list ? { list: g('b' + i).split('\n') }
      : x.kv ? { kv: x.kv.map((r, j) => ({ k: g(`b${i}k${j}`), v: g(`b${i}v${j}`) })) }
      : draft.type === 'statement' ? x : { table: { ...x.table, rows: x.table.rows.map((r, j) => ({ c: r.c.map((v, k) => g(`b${i}r${j}c${k}`)) })) } }));
    return true;
  }
  function readWitness(form) {
    const f = new FormData(form), name = String(f.get('wname') || '').trim(), phone = String(f.get('wphone') || '').trim(), address = String(f.get('waddress') || '').trim();
    if (!name && (phone || address)) { toast("Add the witness's name"); return false; }
    draft.witness = name ? { name, phone, address } : null;
    return true;
  }
  // Saving: the document, and separately the proof of who signed it, when and how.
  function saveProof(d) {
    const s = d.signed, list = (state.proofs = state.proofs || []);
    list.push({ id: d.id, documentId: d.id, title: d.title, tenantId: d.tenantId, hash: d.hash, signature: s.hash, how: s.how, by: s.by, phone: s.phone || '', date: iso(new Date(s.at)), at: s.at, demo: !!s.demo,
      witness: d.witness ? d.witness.name : '', files: (s.files || []).map((x) => x.hash) });
  }
  function docSaved(d, msg) {
    // Edited before it was sent: the paper copy it replaces can't be signed any more.
    const old = d.replaces && byId(documents(), d.replaces); if (old && old.status === 'awaiting') old.status = 'cancelled';
    dropDraft(d.id); draft = null; save(); closeSheet(); go('document/' + d.id); render(); toast(msg); }

  // Sign in the app: a one-time code to the landlord's own number, and their PIN.
  async function docOtpSheet() {
    if (!pinReady) return toast("This browser can't keep a PIN. Choose “Print and sign”.");
    const real = !!(session.uid && window.LHCloud && window.LHCloud.ready), phone = real ? session.phone : state.landlord.phone;
    if (real) {
      setSheet(`${sheetHead('Sign the document')}${loaderHTML('', 'Sending a code to your phone…', true)}`);
      try { await window.LHCloud.sendCode(phone); } catch (e) { if (draft) docReviewSheet(); return toast(e.message); }
      if (!draft) return;
    }
    draft.sign = { real, phone, code: real ? '' : String(Math.floor(100000 + Math.random() * 900000)), codeOk: false };
    setSheet(`${sheetHead('Sign the document')}
      <p class="muted" style="margin-top:0">${real ? `We sent a 6-digit code by SMS to ${LH.prettyPhone(phone)}.` : `This is the demo, so no SMS is sent. Your practice code is <strong class="num">${draft.sign.code}</strong>. The document will be marked as a sample.`}</p>
      <form data-form="docOtp" autocomplete="off">
        <label class="field"><span class="label">One-time code</span><input class="input otp" name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="••••••"></label>
        ${getPin() ? pinField('pin', 'Your app PIN') : `<p class="small muted">You don't have a PIN yet. Choose one now: it shows that it's you holding the phone.</p>${pinFields()}`}
        <button class="btn primary block lg" type="submit">Sign it</button></form>
      <button class="btn ghost block mt-s" data-action="docReview">Back</button>`);
  }

  /* The scanned pages. Too big for the records themselves, so they are kept apart: in this phone's file
     store (IndexedDB), and online in landlords/{uid}/files when syncing is on. Each has its own fingerprint. */
  let filesDb = null;
  const openFiles = () => (filesDb = filesDb || new Promise((ok, no) => { const r = indexedDB.open('landlordhub-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => { filesDb = null; no(r.error); }; }));
  const fileStore = async (mode, fn) => { const db = await openFiles(); return new Promise((ok, no) => { const tx = db.transaction('files', mode), q = fn(tx.objectStore('files')); tx.oncomplete = () => ok(q && q.result); tx.onerror = tx.onabort = () => no(tx.error); }); };
  const clearFiles = () => { putDrafts([]); return fileStore('readwrite', (s) => s.clear()).catch(() => {}); };
  // Sends pages that aren't online yet. Safe to call again: a page online can't be overwritten.
  let sendingFiles = false;
  async function sendFiles() {
    if (sendingFiles || !syncAllowed() || !syncOn() || navigator.onLine === false || !window.LHSync.putFile) return;
    sendingFiles = true;
    try {
      for (const d of documents()) for (const f of (d.signed && d.signed.files) || []) {
        const x = await fileStore('readonly', (s) => s.get(f.id)).catch(() => null);
        if (!x || x.sentTo === session.uid) continue;
        try { await window.LHSync.putFile({ id: f.id, documentId: d.id, hash: f.hash, mime: f.mime }, x.bytes); await fileStore('readwrite', (s) => s.put({ ...x, sentTo: session.uid })); }
        catch (e) { console.warn('Landlord Hub signed copy:', e); }
      }
    } finally { sendingFiles = false; }
  }
  async function readFilePage(f) {
    let x = await fileStore('readonly', (s) => s.get(f.id)).catch(() => null);
    if (!x && syncOn() && window.LHSync.getFile) { const bytes = await window.LHSync.getFile(f.id); if (bytes) { x = { id: f.id, bytes, mime: f.mime, sentTo: session.uid }; fileStore('readwrite', (s) => s.put(x)).catch(() => {}); } }
    return x ? { bytes: x.bytes, ok: LH.sha256(x.bytes) === f.hash } : null;
  }

  const MAX_PAGE = 680 * 1024; // one page must fit in one online record
  // A photo is made smaller (still easy to read), and its QR code is read first if this phone can.
  async function takePage(file) {
    if (file.type === 'application/pdf') {
      if (file.size > MAX_PAGE) throw new Error('That PDF is too big. Add photos of the pages instead.');
      return { bytes: new Uint8Array(await file.arrayBuffer()), mime: 'application/pdf', code: null };
    }
    const url = URL.createObjectURL(file), img = new Image();
    try {
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("That file isn't a photo or a PDF.")); img.src = url; });
      let code = null;
      if ('BarcodeDetector' in window) { try { code = (await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(img)).map((x) => LH.readDocQr(x.rawValue)).find(Boolean) || null; } catch (e) {} }
      for (const side of [1800, 1500, 1200]) {
        const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
        for (const q of [0.8, 0.65, 0.5]) { const b = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', q)); if (b && b.size <= MAX_PAGE) return { bytes: new Uint8Array(await b.arrayBuffer()), mime: 'image/jpeg', code }; }
      }
      throw new Error('That photo is too big to keep.');
    } finally { URL.revokeObjectURL(url); }
  }
  let scan = null; // { id, pages: [{ bytes, mime, code, url }] }
  function scanSheet(busy) {
    const d = byId(documents(), scan.id), read = scan.pages.some((p) => p.code);
    (sheetRoot.classList.contains('open') ? setSheet : openSheet)(`${sheetHead('Add the signed copy')}
      <p class="small muted" style="margin:-4px 0 14px">${esc(d.title)} · ${esc(d.id)}. Add every page, flat and in good light, with the square code showing.</p>
      ${scan.pages.length ? `<div class="scan-pages">${scan.pages.map((p, i) => `<div class="scan-page">${p.url ? `<img src="${p.url}" alt="Page ${i + 1}">` : `<span class="scan-pdf">${icon('file')}PDF</span>`}<button type="button" class="link-btn" data-action="scanRemove" data-i="${i}">Remove</button></div>`).join('')}</div>` : ''}
      <label class="btn block${scan.pages.length ? '' : ' primary lg'}${busy ? ' wait' : ''}">${icon('camera', 'sm')}${busy ? 'Reading the page…' : scan.pages.length ? 'Add another page' : 'Take a photo or choose a file'}<input class="sr" type="file" accept="image/*,application/pdf" multiple data-input="scanPick" ${busy ? 'disabled' : ''}></label>
      ${scan.pages.length ? `<form data-form="scanSave" class="mt" autocomplete="off">
        ${read ? `<div class="banner" style="margin:0 0 14px">${icon('check', 'sm')}<span>The code on the page matches this document.</span></div>`
          : '<label class="field"><span class="label">Last 6 letters and numbers of the document ID on the paper</span><input class="input" name="tail" required maxlength="6" autocapitalize="characters" placeholder="e.g. K7M2QX"><span class="help" style="display:block">The code couldn\'t be read from the photo, so this checks that it\'s the right paper.</span></label>'}
        <button class="btn primary block lg" type="submit" ${busy ? 'disabled' : ''}>Save and lock</button>
        <p class="small muted mt-s" style="text-align:center">Once saved, the signed copy can't be changed.</p></form>` : ''}`);
  }
  const dropScan = () => { if (scan) scan.pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)); scan = null; };

  const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return btoa(s); };
  // The phone's own share screen (Android app, or a browser that has one); otherwise a normal download.
  async function giveFile(name, bytes, mime, share) {
    if (window.LHNative && window.LHNative.shareFile) { await window.LHNative.shareFile(name, toB64(bytes), mime); return true; }
    if (share && navigator.canShare) { const f = new File([bytes], name, { type: mime }); if (navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; } } }
    download(name, bytes, mime); return true;
  }
  const docFileName = (d) => `${d.title.replace(/[^A-Za-z0-9]+/g, '-')}-${d.id}.pdf`;
  // The document as a plain message, for WhatsApp.
  function docText(d) {
    const b = d.body.map((x) => (x.p != null ? x.p : x.h != null ? x.h.toUpperCase() : x.list ? x.list.map((s) => '• ' + s).join('\n') : x.kv ? x.kv.map((r) => `${r.k}: ${r.v}`).join('\n') : x.table.rows.map((r) => r.c.filter(Boolean).join(' · ')).join('\n'))).join('\n\n');
    return `${d.title.toUpperCase()}\n${LH.fmtFormal(parse(d.date))}\n\n${b}\n\nSigned by ${d.signed.by} on ${LH.stampTime(d.signed.at)}${d.signed.demo ? ' (SAMPLE, not a real signature)' : ''}\nDocument ${d.id}`;
  }
  function docSendSheet(d) {
    const t = byId(state.tenants, d.tenantId); if (!t || d.status !== 'signed') return;
    openSheet(`${sheetHead(`Send to ${first(t.name)}`)}<p class="small muted" style="margin:-4px 0 14px">Each time you send it, the date, time and ${LH.prettyPhone(t.phone)} are added to the proof of delivery.${docWasSent(d) ? '' : ' Once you send it, it can\'t be edited.'}</p>
      <button class="btn primary block lg" data-action="docShare" data-id="${esc(d.id)}">${icon('file', 'sm')}Share the PDF</button>
      <a class="btn block mt-s" href="${esc(LH.waLink(t.phone, docText(d)))}" target="_blank" rel="noopener" data-after="docsent" data-ch="whatsapp" data-id="${esc(d.id)}">${icon('chat', 'sm')}Send the words by WhatsApp</a>
      ${d.signed.files && d.signed.files.length ? '<p class="small muted mt">The PDF and the message don\'t show the ink signatures. To send those, open a page under “Signed copy” and share it.</p>' : ''}`);
  }

  const docActions = {
    fixPayment: (d) => fixPaymentSheet(d.id),
    markDelivery: (d) => {
      const t = byId(state.tenants, d.id); if (!t) return;
      openSheet(`${sheetHead('What does your phone show?')}<p class="small muted" style="margin:-4px 0 14px">Look at your ${d.ch === 'sms' ? 'SMS' : 'WhatsApp'} chat with ${esc(first(t.name))}. The time is saved now and can't be changed.</p>
        <div class="list">${[['marked_sent', 'Sent', 'One grey tick'], ['marked_delivered', 'Delivered', 'Two grey ticks'], ['marked_opened', 'Read', 'Two blue ticks'], ['marked_failed', 'Not delivered', '']].map(([k, l, m]) => `<button class="row" data-action="setDelivery" data-ref="${esc(d.ref)}" data-id="${esc(t.id)}" data-ch="${esc(d.ch)}" data-e="${k}"><div class="grow"><div class="title">${l}</div>${m && d.ch !== 'sms' ? `<div class="meta">${m}</div>` : ''}</div></button>`).join('')}</div>`);
    },
    setDelivery: (d) => {
      const t = byId(state.tenants, d.id); if (!t || !/^marked_/.test(d.e)) return;
      logDelivery(byId(documents(), d.ref) ? 'document' : 'notice', d.ref, t, d.ch, d.e);
      save(); if (byId(state.notices, d.ref)) actions.viewNotice({ id: d.ref }); else { closeSheet(); render(); }
      toast('Added to the proof of delivery');
    },
    docNew: (d) => (d.id ? docTypeSheet(d.id) : docTenantSheet()),
    docFor: (d) => docTypeSheet(d.id),
    docType: (d) => { if (!draft || !LH.docType(d.type)) return; draft = { tenantId: draft.tenantId, type: d.type, id: LH.docId(T().getFullYear()) }; docFormSheet(); },
    docEdit: () => draft && docFormSheet(),
    docDraft: (d) => { const x = docDrafts().find((y) => y.id === d.id); if (!x) return; draft = { ...x }; docReviewSheet(); },
    docDraftDrop: (d) => { dropDraft(d.id); draft = null; closeSheet(); render(); toast('Draft deleted'); },
    docLater: (d, el) => { const f = el.closest('.sheet') && el.closest('.sheet').querySelector('form[data-form="docSign"]'); if (!draft || (f && !readWitness(f)) || !keepDraft()) return; const t = draft.tenantId; draft = null; closeSheet(); go('documents/' + t); render(); toast('Saved as a draft'); },
    docWords: (d, el) => { const f = el.closest('.sheet') && el.closest('.sheet').querySelector('form[data-form="docSign"]'); if (!draft || (f && !readWitness(f))) return; const x = draftDoc('print', null); draft.edit = x.body; draft.editTitle = x.title; docWordsSheet(); },
    docPartAdd: (d) => { if (!readWords()) return; const i = Number(d.i) + 1; draft.edit.splice(i, 0, { p: '' }); docWordsSheet(i); },
    docPartDrop: (d) => { if (!readWords()) return; draft.edit.splice(Number(d.i), 1); docWordsSheet(); },
    docReview: () => draft && docReviewSheet(),
    docReplace: (d) => { const o = byId(documents(), d.id); if (!o) return; draft = { tenantId: o.tenantId, type: o.type, id: LH.docId(T().getFullYear()), replaces: o.id, witness: o.witness, title: o.title, body: JSON.parse(JSON.stringify(o.body)) }; const had = docDrafts().find((x) => x.replaces === o.id); if (had) draft = { ...had }; docReviewSheet(); },
    docOtp: (d, el) => { if (!draft || !readWitness(el.closest('form'))) return; if (draft.witness) return toast('A witness signs by hand. Choose “Print and sign”, or clear the name.'); docOtpSheet(); },
    docPrint: (d, el) => {
      if (!draft || !readWitness(el.closest('form'))) return;
      const x = draftDoc('print', draft.witness); documents().push(x);
      log(`Made a ${x.title.toLowerCase()} for ${x.to.name}, to sign on paper (${x.id})`);
      docSaved(x, 'Saved. Print it and sign it.');
    },
    docCancel: (d) => openSheet(`${sheetHead('Cancel this document?')}<p class="muted">It stays in your records, marked as cancelled, and can't be signed any more.</p><div class="btn-row mt"><button class="btn" data-action="closeSheet">Keep it</button><button class="btn danger" data-action="docCancelYes" data-id="${esc(d.id)}">Cancel it</button></div>`),
    docCancelYes: (d) => { const x = byId(documents(), d.id); if (!x || x.status !== 'awaiting') return; x.status = 'cancelled'; log(`Cancelled ${x.title.toLowerCase()} ${x.id}`); save(); closeSheet(); render(); toast('Document cancelled'); },
    docPdf: async (d) => { const x = byId(documents(), d.id); if (!x) return; try { await giveFile(docFileName(x), LH.documentPdf(x), 'application/pdf'); if (!window.LHNative) toast('PDF saved to your downloads'); } catch (e) { console.warn(e); toast("Couldn't open the PDF. Try again."); } },
    docSend: (d) => { const x = byId(documents(), d.id); if (x) docSendSheet(x); },
    docShare: async (d) => {
      const x = byId(documents(), d.id), t = x && byId(state.tenants, x.tenantId); if (!t) return;
      try { if (!(await giveFile(docFileName(x), LH.documentPdf(x), 'application/pdf', true))) return; } catch (e) { console.warn(e); return toast("Couldn't open the PDF. Try again."); }
      logDelivery('document', x.id, t, 'pdf', 'handed'); save(); closeSheet(); render();
    },
    docUpload: (d) => { const x = byId(documents(), d.id); if (!x || x.status !== 'awaiting') return; dropScan(); scan = { id: x.id, pages: [] }; scanSheet(); },
    scanRemove: (d) => { if (!scan) return; const [p] = scan.pages.splice(Number(d.i), 1); if (p && p.url) URL.revokeObjectURL(p.url); scanSheet(); },
    docFile: async (d) => {
      const x = byId(documents(), d.id), f = x && x.signed && x.signed.files[Number(d.i)]; if (!f) return;
      openSheet(`${sheetHead('Signed copy')}${loaderHTML('', 'Opening…', true)}`);
      const got = await readFilePage(f).catch(() => null);
      if (!got) return setSheet(`${sheetHead('Signed copy')}<p class="muted">This page isn't on this phone yet. Connect to the internet and try again.</p>`);
      const url = f.mime === 'application/pdf' ? '' : URL.createObjectURL(new Blob([got.bytes], { type: f.mime }));
      setSheet(`${sheetHead('Signed copy')}${got.ok ? `<div class="seal">${icon('shield', 'sm')}<span>Unchanged since it was locked · <span class="num">${LH.shortPrint(f.hash)}</span></span></div>` : `<div class="seal bad">${icon('info', 'sm')}<span>This page doesn't match its fingerprint. Don't rely on it.</span></div>`}
        ${url ? `<img class="scan-full" src="${url}" alt="Signed page ${Number(d.i) + 1}">` : ''}<button class="btn block mt" data-action="docFileShare" data-id="${esc(x.id)}" data-i="${esc(d.i)}">${icon('download', 'sm')}Save or share</button>`);
      if (url) setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
    docFileShare: async (d) => {
      const x = byId(documents(), d.id), f = x && x.signed && x.signed.files[Number(d.i)], got = f && (await readFilePage(f).catch(() => null)); if (!got) return;
      giveFile(`${x.id}-signed-${Number(d.i) + 1}.${f.mime === 'application/pdf' ? 'pdf' : 'jpg'}`, got.bytes, f.mime, true).catch(() => toast("Couldn't open it. Try again."));
    },
  };

  const docForms = {
    fixPayment: (f) => {
      const p = byId(state.payments, f.get('id')), reason = String(f.get('reason') || '').trim();
      if (!p || session.role !== 'landlord' || p.status !== 'confirmed' || p.kind === 'correction' || LH.correctionOf(state, p.id)) return;
      if (!reason) return toast('Write the reason');
      const c = LH.correctionFor(p, reason, state.landlord.name, Date.now());
      let n = null;
      if (f.get('what') !== 'void') {
        const t = byId(state.tenants, f.get('tenant')), amount = Math.round(Number(f.get('amount')) * 100) / 100, date = String(f.get('date')), method = String(f.get('method'));
        if (!t || !(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > iso(T())) return toast('Check the amount and the date');
        if (t.id === p.tenantId && amount === p.amount && date === p.date && method === p.method) return toast('Nothing has been changed yet');
        n = { tenantId: t.id, amount, date, method, ref: p.ref || '', by: 'landlord', byName: state.landlord.name, status: 'confirmed', replaces: p.id };
        if (t.id === p.tenantId && p.tenancyId) n.tenancyId = p.tenancyId;
      }
      state.payments.push(c);
      log(`Corrected receipt ${p.receipt} (${money(p.amount)} from ${tenantName(p.tenantId)}): ${reason}`);
      if (n) addPayment(n); else save();
      render();
      if (n) receiptSheet(n.id); else closeSheet();
      toast(n ? 'Corrected. This is the new receipt.' : 'Corrected. The amount is owed again.');
    },
    docFields: (f) => {
      if (!draft) return;
      const type = LH.docType(draft.type), c = LH.docContext(state, byId(state.tenants, draft.tenantId), T()), v = {};
      type.fields(c).forEach((x) => { v[x.k] = String(f.get(x.k) || '').trim().slice(0, 2000); });
      const wrong = LH.docProblem(type, c, v); if (wrong) return toast(wrong);
      // New details write the document again, so wording typed by hand is only kept when nothing here changed.
      if (draft.body && JSON.stringify(draft.fields) !== JSON.stringify(v)) { delete draft.body; delete draft.title; toast('Written again with the new details'); }
      draft.fields = v;
      docReviewSheet();
    },
    docSign: () => {},
    docWords: () => {
      if (!readWords()) return;
      const body = LH.cleanBody(draft.edit), title = draft.editTitle.trim().slice(0, 100);
      if (!title) return toast('Write a title');
      if (!body.length) return toast('Write something in the document');
      draft.body = body; draft.title = title; delete draft.edit; delete draft.editTitle;
      docReviewSheet(); toast('Wording saved');
    },
    docOtp: async (f) => {
      const s = draft && draft.sign; if (!s || s.busy) return;
      s.busy = true;
      try {
        if (getPin() && !s.newPin && !(await checkPin(f.get('pin')))) return;
        if (!s.codeOk) {
          const code = String(f.get('otp') || '').trim();
          if (s.real) { const u = await window.LHCloud.confirmCode(code); if (u.uid !== session.uid) throw new Error("That number doesn't match this account."); }
          else if (code !== s.code) return toast("That code doesn't match. Check it and try again.");
          s.codeOk = true;
        }
        if (!getPin()) { if (!(await savePin(f))) return; s.newPin = true; }
        if (!draft) return;
        const d = draftDoc('otp', null);
        d.signed = { how: 'otp', by: state.landlord.name, phone: LH.prettyPhone(s.phone), at: Date.now() };
        if (!s.real) d.signed.demo = true;
        d.signed.hash = LH.signaturePrint(d, d.signed); d.status = 'signed';
        documents().push(d); saveProof(d);
        log(`Signed ${d.title.toLowerCase()} for ${d.to.name} with a one-time code (${d.id})`);
        docSaved(d, 'Signed and locked');
      } catch (e) { toast(e.message || 'Something went wrong. Try again.'); } finally { s.busy = false; }
    },
    scanSave: async (f) => {
      const d = scan && byId(documents(), scan.id); if (!d || d.status !== 'awaiting' || !scan.pages.length || scan.busy) return;
      const byCode = scan.pages.some((p) => p.code);
      if (!byCode && String(f.get('tail') || '').trim().toUpperCase() !== d.id.slice(-6)) return toast("Those don't match this document. Check the ID at the bottom of the paper.");
      scan.busy = true;
      const files = scan.pages.map((p, i) => ({ id: `${d.id}-${i + 1}`, hash: LH.sha256(p.bytes), mime: p.mime, size: p.bytes.length }));
      try { for (let i = 0; i < files.length; i++) await fileStore('readwrite', (s) => s.put({ id: files[i].id, bytes: scan.pages[i].bytes, mime: files[i].mime })); }
      catch (e) { console.warn(e); scan.busy = false; return toast("There's no room on this phone to keep the pages."); }
      const by = [d.from.name, ...(d.parties.includes('tenant') ? [d.to.name] : [])].join(' and ');
      d.signed = { how: 'print', by, at: Date.now(), files, matched: byCode ? 'code' : 'typed' };
      d.signed.hash = LH.signaturePrint(d, d.signed); d.status = 'signed';
      saveProof(d); log(`Added the signed copy of ${d.title.toLowerCase()} for ${d.to.name} (${d.id})`);
      dropScan(); docSaved(d, 'Signed copy saved and locked'); sendFiles();
    },
  };
  const docInputs = {
    fixWhat: (el) => { const box = document.getElementById('fix-details'), off = el.value === 'void'; box.hidden = off; box.querySelectorAll('input,select').forEach((x) => { x.disabled = off; }); },
    scanPick: async (el, e) => {
      if (!scan || (e && e.type !== 'input')) return;
      const files = [...el.files], mine = scan; if (!files.length) return;
      scanSheet(true);
      for (const file of files) {
        if (scan !== mine) return;
        if (mine.pages.length >= 8) { toast('Up to 8 pages'); break; }
        try {
          const p = await takePage(file), d = byId(documents(), mine.id);
          if (p.code && (p.code.id !== d.id || p.code.print !== d.hash.slice(0, 12))) { toast(`That page belongs to ${p.code.id}, not this document`); continue; }
          p.url = p.mime === 'application/pdf' ? '' : URL.createObjectURL(new Blob([p.bytes], { type: p.mime }));
          mine.pages.push(p);
        } catch (err) { toast(err.message || "Couldn't read that file"); }
      }
      if (scan === mine) scanSheet();
    },
  };

  Object.assign(actions, docActions); Object.assign(forms, docForms); Object.assign(inputs, docInputs);

  /* ---------- Event wiring ---------- */
  document.addEventListener('click', (e) => {
    const after = e.target.closest('[data-after]');
    if (after && after.dataset.after === 'noticed') {
      const n = byId(state.notices, after.dataset.n); if (!n) return;
      n.sentTo = [...new Set([...(n.sentTo || []), after.dataset.id])];
      logDelivery('notice', n.id, byId(state.tenants, after.dataset.id), /^sms:/.test(after.getAttribute('href')) ? 'sms' : 'whatsapp', 'handed'); save();
      after.textContent = 'Opened'; after.classList.remove('primary'); return;
    }
    if (after && after.dataset.after === 'docsent') {
      const d = byId(documents(), after.dataset.id), t = d && byId(state.tenants, d.tenantId); if (!t) return;
      logDelivery('document', d.id, t, after.dataset.ch, 'handed'); save(); setTimeout(() => { closeSheet(); render(); }, 400); return;
    }
    if (after && after.dataset.after === 'reminded') {
      state.remindedAt[after.dataset.id] = iso(T());
      const t = byId(state.tenants, after.dataset.id);
      log(`Opened a rent reminder for ${t ? t.name : 'a tenant'}`); save();
      after.textContent = 'Sent'; after.classList.remove('primary');
      const row = after.closest('.remind-btns'); if (row) row.querySelectorAll('.primary').forEach((b) => b.classList.remove('primary'));
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = actions[el.dataset.action];
    if (!fn) return;
    if (el.type !== 'checkbox' && el.type !== 'radio' && !(el.tagName === 'A' && el.getAttribute('href') && el.getAttribute('href') !== '#')) e.preventDefault();
    fn(el.dataset, el, e);
  });
  // In forms with several questions, the keyboard's Enter / Go key moves to the next box (and
  // closes the keyboard on the last one) instead of sending the form half filled in.
  const typeable = (el) => el.matches('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), select');
  const nextBoxes = (form) => [...form.elements].filter((el) => typeable(el) && !el.disabled && el.offsetParent !== null);
  document.addEventListener('focusin', (e) => {
    const el = e.target, form = el.closest && el.closest('form[data-form]');
    if (!form || !typeable(el)) return;
    const boxes = nextBoxes(form);
    if (boxes.length > 1) el.setAttribute('enterkeyhint', boxes.indexOf(el) === boxes.length - 1 ? 'done' : 'next');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const el = e.target, form = el.closest && el.closest('form[data-form]');
    if (!form || !typeable(el) || el.tagName === 'SELECT') return;
    const boxes = nextBoxes(form);
    if (boxes.length < 2) return; // one-box forms (phone number, code) still send on Enter
    e.preventDefault();
    const next = boxes[boxes.indexOf(el) + 1];
    if (next) next.focus(); else el.blur();
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = forms[f.dataset.form];
    if (fn) fn(new FormData(f), f);
  });
  document.addEventListener('input', (e) => {
    const el = e.target.closest('[data-input]');
    if (el && inputs[el.dataset.input]) inputs[el.dataset.input](el, e);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetRoot.classList.contains('open')) closeSheet(); });
  window.addEventListener('hashchange', () => { if (sheetRoot.classList.contains('open')) closeSheet(); render(); });
  window.addEventListener('online', render);
  window.addEventListener('online', () => setTimeout(() => { topUpReceipts(); sendFiles(); }, 1000));
  window.addEventListener('offline', render);

  load();
  if (session && getPin()) showLock();
  render();

  // Records online: carry on syncing if this device was syncing when it was last open.
  if (window.LHCloud && window.LHCloud.ready && session && session.uid && session.member) {
    window.LHCloud.whenReady().then((u) => { if (u && u.uid === session.uid) startMemberSync(); });
  } else if (window.LHCloud && window.LHCloud.ready && session && session.uid && cloudPref().uid === session.uid) {
    window.LHCloud.whenReady().then((u) => { if (u && u.uid === session.uid) startSync(); });
  }

  // Android app: record any MoMo / Airtel payments that came in while the app was closed.
  setTimeout(() => nativeSmsSync(), 600);
  setTimeout(() => scheduleRentNotes(), 1200); // rent reminders: refreshed every time the app opens

  // Shared from another app (Android: Share → Landlord Hub on a MoMo/Airtel SMS): open the reader with it.
  try {
    const q = new URLSearchParams(location.search), shared = [q.get('title'), q.get('text')].filter(Boolean).join('\n');
    if (shared) {
      history.replaceState(null, '', location.pathname + (location.hash || '#/home'));
      if (session && session.role === 'landlord') setTimeout(() => smsSheet(shared), 300);
      else toast('Sign in as the landlord to record this payment');
    }
  } catch (e) {}

  // Offline support where the browser allows it (not inside sandboxed hosts).
  try {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', () => { try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {} });
    }
  } catch (e) {}
})();
