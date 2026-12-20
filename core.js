/* Landlord Hub — core: dates, money, phone networks, ledger maths, messages, demo data.
   No framework, no build step. Everything here is pure and testable. */
(function () {
  const LH = (window.LH = {});

  /* ---------- Dates ---------- */
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  LH.MONTHS = MONTHS;
  LH.MONTHS_LONG = MONTHS_LONG;
  LH.iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  LH.parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  LH.today = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
  LH.addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  LH.fmtDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  LH.fmtDay = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  LH.fmtLong = (d) => `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}`;
  // For letters and receipts: 1 December 2026.
  LH.fmtFormal = (d) => `${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
  LH.monthLabel = (d) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  LH.termLabel = (d) => `Term ${Math.floor(d.getMonth() / 4) + 1}, ${d.getFullYear()}`;
  LH.daysBetween = (a, b) => Math.round((b - a) / 864e5);

  /* ---------- Money ---------- */
  LH.money = (n) => {
    const v = Math.round((n || 0) * 100) / 100;
    const frac = Math.abs(v % 1) > 0.001;
    const s = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2 });
    return (v < 0 ? '−' : '') + 'K' + s;
  };

  /* ---------- Phones & networks ---------- */
  LH.cleanPhone = (p) => {
    let d = String(p || '').replace(/\D/g, '');
    if (d.startsWith('260')) d = '0' + d.slice(3);
    if (d.length === 9) d = '0' + d;
    return d;
  };
  LH.network = (p) => {
    const pre = LH.cleanPhone(p).slice(0, 3);
    if (['096', '076'].includes(pre)) return 'MTN';
    if (['097', '077', '057'].includes(pre)) return 'Airtel';
    if (['095', '075'].includes(pre)) return 'Zamtel';
    return null;
  };
  LH.wallet = (net) => ({ MTN: 'MTN MoMo', Airtel: 'Airtel Money', Zamtel: 'Zamtel Kwacha' }[net] || 'Mobile money');
  // Only digits ever come out, so it is safe to put straight into the page.
  LH.prettyPhone = (p) => { const d = LH.cleanPhone(p); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d; };
  LH.intl = (p) => '260' + LH.cleanPhone(p).slice(1);
  LH.waLink = (p, text) => (p ? `https://wa.me/${LH.intl(p)}` : 'https://wa.me/') + `?text=${encodeURIComponent(text)}`;
  LH.smsLink = (p, text) => `sms:+${LH.intl(p)}?body=${encodeURIComponent(text)}`;

  // Ids for new records: the time, then 10 letters and digits from the phone's secure random numbers, so they never clash and can't be guessed.
  LH.uid = (prefix) => {
    const b = new Uint8Array(10); (window.crypto || globalThis.crypto).getRandomValues(b);
    return prefix + Date.now().toString(36).slice(-4) + Array.from(b, (x) => (x % 36).toString(36)).join('');
  };

  /* ---------- Ledger ----------
     Monthly units are charged every month on the tenant's due day.
     Boarding beds are charged per term (terms start January, May and September).
     Payments are applied oldest charge first. */
  // How many months one payment covers: 4 for boarding terms, otherwise the tenant's own choice
  // (1 = every month, 3 = every 3 months, 12 = once a year …).
  LH.every = (t, u) => (u.period === 'term' ? 4 : Math.max(1, Math.min(24, Math.round(Number(t.every) || 1))));
  LH.periods = function (t, u, today) {
    const out = [];
    const s = LH.parse(t.since);
    let y = s.getFullYear(), m = s.getMonth();
    const term = u.period === 'term';
    const every = LH.every(t, u);
    if (term) m -= m % 4;
    const end = t.ended && LH.parse(t.ended) < today ? LH.parse(t.ended) : today;
    const ey = end.getFullYear(), em = end.getMonth();
    let i = 0;
    while (y < ey || (y === ey && m <= em)) {
      if (term ? m % 4 === 0 : i % every === 0) {
        const first = new Date(y, m, 1), last = new Date(y, m + every - 1, 1);
        const n = term ? 1 : every; // a term's rent is already per term
        const r = LH.rateAt(u, first); // the rent in force when this period starts
        const due = LH.dueOn(y, m, t.dueDay);
        out.push({
          start: first, months: term ? 4 : every,
          due: due < s ? s : due, // nobody is late for days before they moved in
          rent: r.rent * n,
          service: r.service * n,
          amount: (r.rent + r.service) * n,
          label: term ? LH.termLabel(first) : every === 1 ? LH.monthLabel(first) : `${LH.monthLabel(first)} – ${LH.monthLabel(last)}`,
        });
      }
      i++; m++; if (m > 11) { m = 0; y++; }
    }
    return out;
  };

  /* ---------- Rent changes ----------
     A unit's rent can change over time (a rent increase from 1 January, say). u.rent and u.service
     are what it started at; u.rates lists each change and the day it starts: [{ from, rent, service }].
     Every rent period uses the rate in force on its first day, so a change never rewrites past months. */
  LH.rateAt = function (u, date) {
    const d = typeof date === 'string' ? date : LH.iso(date);
    let r = { rent: Number(u.rent) || 0, service: Number(u.service) || 0 };
    for (const c of u.rates || []) if (c.from <= d) r = { rent: Number(c.rent) || 0, service: Number(c.service) || 0 };
    return r;
  };
  // The next change still to come, if one is booked.
  LH.nextRate = (u, today) => (u.rates || []).find((c) => c.from > LH.iso(today)) || null;
  // Book a new rent from a day. A newer decision replaces any change booked for that day or later.
  LH.setRate = function (u, from, rent, service) {
    const before = LH.rateAt(u, LH.addDays(LH.parse(from), -1));
    u.rates = (u.rates || []).filter((c) => c.from < from);
    if (before.rent === rent && before.service === service) return false; // nothing actually changes
    u.rates.push({ from, rent, service });
    return true;
  };
  // Days a rent change can start: the 1st of a month, or the first day of a term for bed spaces.
  LH.startChoices = function (term, today) {
    const out = [];
    const y = today.getFullYear(), m = today.getMonth();
    if (term) {
      for (let k = 0; out.length < 4; k++) {
        const d = new Date(y, m - (m % 4) + 4 * k, 1);
        out.push({ value: LH.iso(d), label: `${LH.termLabel(d)} (from ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()})`, past: d < today });
      }
    } else {
      for (let k = 0; k <= 12; k++) {
        const d = new Date(y, m + k, 1);
        out.push({ value: LH.iso(d), label: `1 ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}${k === 0 ? ' (this month)' : ''}`, past: k === 0 });
      }
    }
    return out;
  };

  // Rent due on any day 1–31; in shorter months it falls on the last day (e.g. 31st → 30 April, 28 February).
  LH.dueOn = function (y, m, day) {
    const d = new Date(y, m, 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return new Date(d.getFullYear(), d.getMonth(), Math.min(Math.max(1, Number(day) || 1), last));
  };

  /* ---------- Tenancies ----------
     A tenant (the person) can have several tenancies over time: one per space they rented, from the
     day they moved in to the day they left. Rent is charged per tenancy, using that space's rent at
     the time, so moving rooms or leaving and coming back never changes what was charged before.
     A tenancy has:
       moveIn / moveOut       when the person lived there (moveOut empty while they still do)
       chargeFrom / chargeTo  which rent periods it pays for (default: moveIn / moveOut). A move takes
                              effect at the next rent period, so the old one is charged to the end of
                              the current period and the new one from the start of the next.
       space                  a copy of the space's name and rent, so old history survives even if the
                              space or property is later deleted. */
  LH.tenanciesOf = (state, t) => (state.tenancies || []).filter((x) => x.tenantId === t.id)
    .sort((a, b) => (a.moveIn < b.moveIn ? -1 : a.moveIn > b.moveIn ? 1 : 0));
  // The space a tenancy is for: the live one if it still exists, otherwise its saved copy.
  LH.spaceOf = (state, tn) => (state.units || []).find((u) => u.id === tn.unitId) || tn.space || null;
  LH.spaceCopy = (u) => (u ? { label: u.label, rent: u.rent, service: u.service || 0, serviceName: u.serviceName || '', period: u.period, rates: (u.rates || []).slice(), propertyId: u.propertyId } : null);
  // Every rent period the person has been charged for, across all their tenancies, oldest first.
  LH.tenantPeriods = function (state, t, today) {
    const tns = LH.tenanciesOf(state, t);
    if (!tns.length) { const u = (state.units || []).find((x) => x.id === t.unitId); return u ? LH.periods(t, u, today) : []; }
    const out = [];
    tns.forEach((tn) => {
      const u = LH.spaceOf(state, tn); if (!u) return;
      const from = tn.chargeFrom || tn.moveIn, to = tn.chargeTo || tn.moveOut || null;
      if (to && to < from) return; // moved on before it was ever charged
      LH.periods({ since: from, ended: to, dueDay: tn.dueDay, every: tn.every }, u, today)
        .forEach((p) => { p.tenancyId = tn.id; p.space = u.label; out.push(p); });
    });
    return out;
  };
  // The tenancy a person has now (or had last), and its space.
  LH.currentTenancy = (state, t) => { const tns = LH.tenanciesOf(state, t); return tns.find((x) => !x.moveOut) || tns[tns.length - 1] || null; };

  /* ---------- Starting and ending tenancies ----------
     The person record keeps a copy of their current tenancy (space, move-in date, due day, deposit,
     and "ended" when they have no current home) so screens can show it quickly. */
  LH.mirrorTenancy = function (state, t) {
    const tn = LH.currentTenancy(state, t); if (!tn) return;
    t.tenancyId = tn.id; t.unitId = tn.unitId; t.since = tn.moveIn;
    t.dueDay = tn.dueDay; t.every = tn.every; t.deposit = tn.deposit;
    t.ended = tn.moveOut || null;
    if (!t.ended) delete t.ended;
  };
  // A new tenancy in a space, from a move-in day. plan: { dueDay, every, deposit, chargeFrom }
  LH.startTenancy = function (state, t, unitId, moveIn, plan) {
    const u = (state.units || []).find((x) => x.id === unitId); if (!u) return null;
    state.tenancies = state.tenancies || [];
    const tn = { id: LH.uid('tn'), tenantId: t.id, name: t.name, phone: t.phone, propertyId: u.propertyId, roomId: u.roomId || '', unitId, spaceNo: u.spaceNo || 1,
      moveIn, moveOut: null, dueDay: plan.dueDay, every: u.period === 'term' ? 1 : (plan.every || 1), deposit: plan.deposit || 0, space: LH.spaceCopy(u) };
    // Someone coming back soon after leaving is never charged twice for a period they already paid
    // for: the new tenancy starts at the first period not yet charged.
    let from = plan.chargeFrom || moveIn;
    const before = LH.tenanciesOf(state, t).filter((x) => x.moveOut);
    if (before.length) {
      let paidTo = null;
      before.forEach((x) => {
        const sp = LH.spaceOf(state, x); if (!sp) return;
        const end = LH.parse(x.chargeTo || x.moveOut);
        LH.periods({ since: x.chargeFrom || x.moveIn, ended: x.chargeTo || x.moveOut, dueDay: x.dueDay, every: x.every }, sp, LH.addDays(end, 1))
          .forEach((p) => { const next = new Date(p.start.getFullYear(), p.start.getMonth() + p.months, 1); if (!paidTo || next > paidTo) paidTo = next; });
      });
      if (paidTo && LH.parse(from) < paidTo) {
        let d = paidTo;
        if (u.period === 'term') d = new Date(d.getFullYear(), d.getMonth() + ((4 - (d.getMonth() % 4)) % 4), 1);
        from = LH.iso(d);
      }
    }
    if (from !== moveIn) tn.chargeFrom = from;
    state.tenancies.push(tn);
    LH.mirrorTenancy(state, t);
    return tn;
  };
  // Leaving: the current period is still charged, as it always was.
  LH.endTenancy = function (state, t, day) {
    const tn = LH.currentTenancy(state, t); if (!tn || tn.moveOut) return null;
    tn.moveOut = day; tn.space = LH.spaceCopy(LH.spaceOf(state, tn)) || tn.space;
    LH.mirrorTenancy(state, t);
    return tn;
  };
  /* Brings older records up to date: rooms (spaces grouped into rooms; a flat or shop is a room with
     one space), one tenancy per tenant, and each payment linked to its tenancy. Safe to run again. */
  LH.migrate = function (state) {
    let changed = false;
    state.rooms = state.rooms || [];
    state.tenancies = state.tenancies || [];
    ['documents', 'proofs', 'deliveries'].forEach((k) => { if (!Array.isArray(state[k])) { state[k] = []; changed = true; } });
    const props = {}; (state.properties || []).forEach((p) => { props[p.id] = p; });
    const houseOf = (u) => u.house || (u.label.includes(' · ') ? u.label.split(' · ')[0] : u.label);
    // Rooms
    (state.units || []).forEach((u) => {
      if (u.roomId && state.rooms.some((r) => r.id === u.roomId)) return;
      const shared = (props[u.propertyId] || {}).kind === 'boarding';
      const name = shared ? houseOf(u) : u.label;
      let room = shared && state.rooms.find((r) => r.propertyId === u.propertyId && r.name === name);
      if (!room) { room = { id: LH.uid('rm'), propertyId: u.propertyId, name }; state.rooms.push(room); }
      u.roomId = room.id; changed = true;
    });
    // Space numbers within each room, in list order.
    const seen = {};
    (state.units || []).forEach((u) => {
      seen[u.roomId] = (seen[u.roomId] || 0) + 1;
      if (u.spaceNo !== seen[u.roomId]) { u.spaceNo = seen[u.roomId]; changed = true; }
    });
    // Tenancies
    (state.tenants || []).forEach((t) => {
      if (t.tenancyId && state.tenancies.some((x) => x.id === t.tenancyId)) return;
      if (state.tenancies.some((x) => x.tenantId === t.id)) { t.tenancyId = LH.currentTenancy(state, t).id; changed = true; return; }
      const u = (state.units || []).find((x) => x.id === t.unitId);
      const tn = { id: LH.uid('tn'), tenantId: t.id, name: t.name, phone: t.phone, propertyId: u ? u.propertyId : '', roomId: u ? u.roomId : '', unitId: t.unitId, spaceNo: u ? u.spaceNo : 1,
        moveIn: t.since, moveOut: t.ended || null, dueDay: t.dueDay, every: t.every || 1, deposit: t.deposit || 0, space: LH.spaceCopy(u) };
      state.tenancies.push(tn); t.tenancyId = tn.id; changed = true;
    });
    // Payments belong to the tenancy they were paid during (or the person's latest one).
    (state.payments || []).forEach((p) => {
      if (p.tenancyId && state.tenancies.some((x) => x.id === p.tenancyId)) return;
      const tns = state.tenancies.filter((x) => x.tenantId === p.tenantId).sort((a, b) => (a.moveIn < b.moveIn ? -1 : 1));
      if (!tns.length) return;
      const during = tns.filter((x) => x.moveIn <= p.date).pop() || tns[0];
      p.tenancyId = during.id; changed = true;
    });
    return changed;
  };

  // The first rent period still to come that the money paid so far doesn't cover in full.
  // → { period, left: what is still to pay on it, covered: the last future period already paid }
  LH.nextUnpaid = function (state, t, today, o) {
    let months = Math.min(600, o.months);
    for (let k = 0; k < 3; k++, months *= 2) {
      const list = LH.tenantPeriods(state, t, new Date(today.getFullYear(), today.getMonth() + months + 1, 0));
      let left = o.paid, covered = null;
      for (let i = 0; i < list.length; i++) {
        if (left < list[i].amount - 0.001) return { period: list[i], left: list[i].amount - left, covered };
        left -= list[i].amount; if (i >= o.from && list[i].amount > 0) covered = list[i];
      }
      if (t.ended) break; // no more rent to come
    }
    return { period: null, left: 0, covered: null };
  };

  LH.account = function (state, t, today) {
    const ctn = LH.currentTenancy(state, t);
    const u = (ctn && LH.spaceOf(state, ctn)) || state.units.find((x) => x.id === t.unitId);
    const plan = ctn || t; // due day and how often they pay come from the current tenancy
    const step = LH.every(plan, u);
    const now = LH.rateAt(u, today);
    const per = (now.rent + now.service) * (u.period === 'term' ? 1 : step);
    const ps = LH.tenantPeriods(state, t, today);
    const pays = state.payments
      .filter((p) => p.tenantId === t.id && p.status === 'confirmed')
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const charged = ps.reduce((s, p) => s + p.amount, 0);
    const paid = pays.reduce((s, p) => s + p.amount, 0);
    const balance = Math.round((charged - paid) * 100) / 100;

    let rem = paid, oldest = null;
    for (const p of ps) {
      if (rem >= p.amount - 0.001) { p.paidAmt = p.amount; rem -= p.amount; p.state = 'paid'; }
      else { p.paidAmt = rem; rem = 0; p.state = p.paidAmt > 0 ? 'partial' : 'unpaid'; if (!oldest) oldest = p; }
    }
    const cur = ps[ps.length - 1];
    /* overdue: the part of the balance whose due day has passed (this period's rent may not be due yet).
       nextAmount: what is left to pay on dueDate, after any part payment or credit. */
    const round = (n) => Math.round(n * 100) / 100;
    const overdue = round(ps.reduce((s, p) => s + (p.state !== 'paid' && p.due < today ? p.amount - p.paidAmt : 0), 0));
    const res = { unit: u, periods: ps, payments: pays, charged, paid, balance, overdue, per, current: cur, daysLate: 0, aheadUntil: null, nextAmount: overdue || balance };

    if (balance <= 0) {
      res.status = 'paid';
      // Spend the credit on the rent to come, at the rent in force then (a booked rent increase counts).
      const next = LH.nextUnpaid(state, t, today, { paid, from: ps.length, months: step * (per > 0 ? Math.ceil(-balance / per) + 2 : 2) });
      if (next.period) { res.dueDate = next.period.due; res.nextAmount = round(next.left); }
      else {
        const base = cur ? cur.due : LH.parse((ctn && (ctn.chargeFrom || ctn.moveIn)) || t.since);
        res.dueDate = LH.dueOn(base.getFullYear(), base.getMonth() + (cur ? step : 0), plan.dueDay); res.nextAmount = per;
      }
      if (next.covered && -balance > 0) {
        const c = next.covered.start;
        res.aheadUntil = u.period === 'term' ? LH.termLabel(c) : LH.monthLabel(new Date(c.getFullYear(), c.getMonth() + next.covered.months - 1, 1));
      }
    } else {
      res.dueDate = oldest.due;
      if (oldest.due < today) {
        res.daysLate = LH.daysBetween(oldest.due, today);
        res.status = oldest.paidAmt > 0 && balance <= per ? 'partial' : 'overdue';
      } else {
        res.status = oldest.paidAmt > 0 ? 'partial' : 'due';
      }
    }
    return res;
  };

  /* ---------- Money in, month by month, and who is late ----------
     The figures on Home, "See graphs of your money" (Collections) and "Who has not paid".
     Checked against a separate, plainly written calculation in tests/money.test.js. */
  const r2 = (n) => Math.round(n * 100) / 100;
  // The home a tenant has now, or had last.
  const homeNow = (state, t) => {
    if (!t) return null;
    const u = (state.units || []).find((x) => x.id === t.unitId); if (u) return u;
    const tn = LH.currentTenancy(state, t);
    return tn ? LH.spaceOf(state, tn) || { propertyId: tn.propertyId || '' } : null;
  };
  // Where a payment belongs: the home the tenant had when paying, not the one they have now.
  LH.placeOfPayment = (state, p) => {
    const tn = p.tenancyId && (state.tenancies || []).find((x) => x.id === p.tenancyId);
    return (tn && LH.spaceOf(state, tn)) || homeNow(state, (state.tenants || []).find((t) => t.id === p.tenantId));
  };
  /* One month: rent that fell due in it (expected), money that came in (received, by the day it was paid,
     corrections included) and deductions. Every tenant counts, past ones too, at every home they had.
     With a property, only that property's rent, money and deductions. */
  LH.monthStats = function (state, y, m, today, propertyId) {
    const here = (u) => !propertyId || (!!u && u.propertyId === propertyId);
    const inMonth = (d) => d.getFullYear() === y && d.getMonth() === m;
    let expected = 0, received = 0, deductions = 0;
    (state.tenants || []).forEach((t) => LH.tenantPeriods(state, t, today).forEach((p) => {
      if (!inMonth(p.due)) return;
      const tn = p.tenancyId && (state.tenancies || []).find((x) => x.id === p.tenancyId);
      if (here((tn && LH.spaceOf(state, tn)) || homeNow(state, t))) expected += p.amount;
    }));
    (state.payments || []).forEach((p) => { if (p.status === 'confirmed' && inMonth(LH.parse(p.date)) && here(LH.placeOfPayment(state, p))) received += p.amount; });
    (state.deductions || []).forEach((d) => { if (inMonth(LH.parse(d.date)) && (!propertyId || d.propertyId === propertyId)) deductions += d.amount; });
    return { expected: r2(expected), received: r2(received), deductions: r2(deductions) };
  };
  // The years that have any rent due, money in or deductions, newest first (always this year).
  LH.moneyYears = function (state, today) {
    const now = today.getFullYear(), yr = (s) => Number(String(s || '').slice(0, 4)) || now;
    const first = Math.min(now,
      ...(state.payments || []).map((p) => yr(p.date)),
      ...(state.deductions || []).map((d) => yr(d.date)),
      ...(state.tenancies || []).map((tn) => yr(tn.chargeFrom || tn.moveIn)),
      ...(state.tenants || []).map((t) => yr(t.since)));
    const out = []; for (let y = now; y >= first; y--) out.push(y);
    return out;
  };
  /* One word for where a tenant stands, the same on every screen. Exactly one applies:
     late     rent past its due day is still unpaid (part paid or not)
     partial  part of the rent due is paid, and its due day hasn't passed
     due      rent is owed, its due day hasn't passed, nothing paid on it yet
     paid     nothing owed (paid up, or ahead) */
  LH.rentState = (a) => (a.overdue > 0 ? 'late' : a.balance > 0 ? (a.status === 'partial' ? 'partial' : 'due') : 'paid');
  /* Who has not paid: everyone with rent past its due day still unpaid, the longest late first.
     A tenant who moved out still owing counts too (marked past). */
  LH.lateTenants = (state, today) => (state.tenants || [])
    .map((t) => ({ t, a: LH.account(state, t, today), past: !!t.ended }))
    .filter((s) => s.a.overdue > 0)
    .sort((x, y) => y.a.daysLate - x.a.daysLate || y.a.overdue - x.a.overdue);

  /* ---------- Reading mobile money messages ----------
     Finds payments in the "money received" SMS that MTN MoMo, Airtel Money and Zamtel Kwacha send.
     Wording differs between networks and changes over time, so this looks for the parts every such
     message has: an amount, the sender's number, often their name and a transaction ID.
     Messages about money sent, airtime, bundles or balances only are ignored. */
  LH.parseMoneySms = function (text) {
    const out = [];
    // Split pasted text into separate messages: blank lines, or a new "You have received"/"Money received" start.
    const parts = String(text || '').replace(/\r/g, '').split(/\n\s*\n|(?=\b(?:You have received|Money received|Received ZMW|Received K)\b)/i).map((s) => s.trim()).filter(Boolean);
    for (const raw of parts) {
      const s = raw.replace(/\s+/g, ' ');
      if (!/receiv|credited|deposit/i.test(s)) continue;              // only money coming in
      // What the sender typed ("Reason: Airtime", "Message from sender: …") says nothing about what kind of message it is.
      const own = s.replace(/\b(Reason|Message from sender)\s*:.*?(?=\b(?:Financial Transaction|Money received|Dial|TID)\b|$)/gi, ' ');
      if (/\b(you have sent|sent to|you paid|payment to|withdraw|airtime|bundle)\b/i.test(own)) continue;
      // Amount: the first ZMW/K figure that isn't a balance or a fee.
      let amount = null;
      const re = /\b(?:ZMW|ZK|K)\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)|\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s?(?:ZMW|ZK)\b(?!\s?[0-9])/gi; let m;
      while ((m = re.exec(s))) {
        const before = s.slice(Math.max(0, m.index - 22), m.index).toLowerCase();
        if (/bal|balance|fee|charge|levy/.test(before)) continue;
        amount = Number((m[1] || m[2]).replace(/,/g, '')); break;
      }
      if (!(amount > 0)) continue;
      // The sender's number: looked for first in the "from …" part (before the transaction ID or balance),
      // where networks write it as 0966…, 260966…, +260 96 612 3456 or just 966123456.
      const FULL = /(?:\+?260|\b0)[\s-]?(?:9[5-7]|7[5-7]|57)(?:[\s-]?\d){7}(?!\d)/;
      const BARE = /\b(?:9[5-7]|7[5-7]|57)\d{7}\b/;
      const fromPart = (s.match(/\bfrom\b(.*?)(?=\b(?:Txn|Trans|Transaction|Financial|TID|Ref|Reference|Bal|Balance|New balance|Your)\b|$)/i) || [])[1] || '';
      const ph = fromPart.match(FULL) || fromPart.match(BARE) || s.match(FULL);
      const phone = ph ? LH.cleanPhone(ph[0]) : null;
      const nm = s.match(/from\s+(?:[+0-9 ()]{9,}\s*)?([A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+){0,3})/);
      let name = nm ? nm[1].replace(/(\s+(On|At|Ref|Txn|Transaction|Your|New|Amount|ZMW))+$/i, '').trim() : null;
      // Airtel / Zamtel → MTN: "from Airtel NFS - Ruth Tembo (XXXXXXX0333)", or just "from AIRTEL NFS".
      const viaNfs = s.match(/\bfrom\s+(?:[A-Za-z]+\s+)?NFS\b(?:\s*-\s*([A-Za-z][A-Za-z' -]*[A-Za-z]))?/i);
      if (viaNfs) name = viaNfs[1] ? viaNfs[1].trim() : null;
      // Zamtel: "from mary banda - 970000444 on 04-11-2026 …" (small letters, number after the name).
      const zam = s.match(/\bfrom\s+([A-Za-z][A-Za-z' ]*[A-Za-z])\s+-\s+\+?\d{9,12}\b/i);
      if (zam) name = zam[1].trim();
      const id = s.match(/(?:Transaction\s*ID|Trans\.?\s*ID|Txn\.?\s*ID|TID|Financial Transaction Id|Ref(?:erence)?)[:.\s#]*([A-Z0-9][A-Z0-9.\-]{4,})/i);
      const dt = s.match(/(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
      let date = null;
      if (dt) {
        if (dt[1]) date = `${dt[1]}-${dt[2]}-${dt[3]}`;
        else { const y = dt[6].length === 2 ? '20' + dt[6] : dt[6]; date = `${y}-${String(dt[5]).padStart(2, '0')}-${String(dt[4]).padStart(2, '0')}`; }
      }
      // Airtel writes the day only inside its transaction ID: "CI261117.1413.…" is 17 November 2026.
      if (!date) date = (LH.smsTime(s) || '').slice(0, 10) || null;
      // Which wallet received it: named in the message, otherwise the app uses the landlord's own network.
      const net = /financial transaction id|momo from mtn/i.test(s) ? 'MTN' : /airtel/i.test(s) ? 'Airtel' : /zamtel|kwacha/i.test(s) ? 'Zamtel' : /mtn|momo/i.test(s) ? 'MTN' : null;
      out.push({ raw, amount, phone, name, ref: id ? id[1].replace(/\.$/, '') : null, date, net });
    }
    return out;
  };

  /* ---------- When rent reminders go out ----------
     Usual: 5 days and 3 days before the due date, on the due day and 3 days late. The landlord changes the
     usual days for everyone (state.reminders) or for one tenant in their details (tenant.remind). A tenant
     chooses the days for their own phone. */
  LH.REMIND_DAYS = [
    { key: 'before7', days: -7, name: '7 days before', title: 'Rent due in 7 days' },
    { key: 'before5', days: -5, name: '5 days before', title: 'Rent due in 5 days' },
    { key: 'before3', days: -3, name: '3 days before', title: 'Rent due in 3 days' },
    { key: 'before1', days: -1, name: '1 day before', title: 'Rent due tomorrow' },
    { key: 'dueDay', days: 0, name: 'On the due day', title: 'Rent due today' },
    { key: 'late3', days: 3, name: '3 days late', title: 'Rent 3 days late' },
    { key: 'weekly', days: 10, name: 'Every week after that', title: 'Rent still unpaid' },
  ];
  LH.REMIND_USUAL = { before7: false, before5: true, before3: true, before1: false, dueDay: true, late3: true, weekly: false };
  // Only the known days, each true or false; anything missing takes the usual choice.
  LH.remindClean = (r) => { const out = {}; LH.REMIND_DAYS.forEach(({ key }) => { out[key] = r && typeof r[key] === 'boolean' ? r[key] : LH.REMIND_USUAL[key]; }); return out; };
  // Brings saved settings up to date: 5 days before is on again, unless reminders before the due date had been turned off.
  LH.remindUpgrade = function (r) {
    if (r.v3) return r;
    if (!r.v2) { r.before3 = r.before3 !== undefined ? r.before3 : r.before5 !== false; r.weekly = false; }
    r.before5 = r.before3 !== false;
    return Object.assign(r, LH.remindClean(r), { v2: true, v3: true });
  };
  // The days for one tenant: their own, or the landlord's usual ones.
  LH.remindFor = (general, t) => LH.remindClean((t && t.remind) || general);
  LH.remindSame = (a, b) => LH.REMIND_DAYS.every(({ key }) => !!a[key] === !!b[key]);
  // "5 and 3 days before, on the due day, 3 days late"
  LH.remindWords = function (on) {
    const before = LH.REMIND_DAYS.filter((d) => d.days < 0 && on[d.key]).map((d) => -d.days), out = [];
    if (before.length) out.push(`${before.length > 1 ? `${before.slice(0, -1).join(', ')} and ${before[before.length - 1]}` : before[0]} day${before.length === 1 && before[0] === 1 ? '' : 's'} before`);
    if (on.dueDay) out.push('on the due day'); if (on.late3) out.push('3 days late'); if (on.weekly) out.push('then every week');
    const s = out.join(', '); return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'No reminders';
  };
  // The latest reminder day that has come for rent due on `due` (null: none yet). A tenant who has had no
  // reminder since that day still needs one.
  LH.remindSince = function (on, due, today) {
    let last = null;
    const see = (d) => { if (d <= today && (!last || d > last)) last = d; };
    LH.REMIND_DAYS.forEach((x) => { if (on[x.key] && x.key !== 'weekly') see(LH.addDays(due, x.days)); });
    if (on.weekly) { const w = Math.floor((LH.daysBetween(due, today) - 3) / 7); if (w >= 1) see(LH.addDays(due, 3 + 7 * w)); }
    return last;
  };

  /* ---------- Rent reminders as phone notifications (Android app) ----------
     Plans the notifications at 9:00 on the chosen days. Only rent still owed is included; a landlord's tenants due
     the same day share one notification.
     owing: [{ id, name, place, amount, due (Date), on (this tenant's own days, if any) }]   on: the usual days
     self: the tenant's own phone, so it speaks to them and opens the app to pay.
     Returns [{ id, at, kind, ids, title, body }], soonest first, for times after `now`, at most `days` ahead. */
  LH.planRentReminders = function (owing, on, now, money, days, self) {
    const horizon = LH.addDays(now, days || 60);
    const at9 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0);
    const KINDS = {}; LH.REMIND_DAYS.forEach((d) => { KINDS[d.key] = d.title; });
    const groups = {};
    const add = (kind, when, x) => {
      const at = at9(when);
      if (at <= now || at > horizon) return;
      const key = kind + '|' + LH.iso(at);
      (groups[key] = groups[key] || { kind, at, items: [] }).items.push(x);
    };
    owing.forEach((x) => {
      if (!(x.amount > 0) || !x.due) return;
      const mine = x.on || on;
      LH.REMIND_DAYS.forEach((d) => { if (mine[d.key] && d.key !== 'weekly') add(d.key, LH.addDays(x.due, d.days), x); });
      if (mine.weekly) for (let w = 1; w <= 8; w++) add('weekly', LH.addDays(x.due, 3 + 7 * w), x);
    });
    // A stable number for each notification, so it can be replaced or cancelled later.
    const num = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 2000000000; return h + 1; };
    return Object.keys(groups).sort((a, b) => groups[a].at - groups[b].at || (a < b ? -1 : 1)).map((key) => {
      const g = groups[key], it = g.items, one = it.length === 1;
      const total = it.reduce((s, x) => s + x.amount, 0);
      const dueWord = /^before/.test(g.kind) ? `is due on ${LH.fmtFormal(it[0].due)}` : g.kind === 'dueDay' ? 'is due today' : 'is still unpaid';
      if (self) {
        return { id: num('me|' + key), at: g.at, kind: g.kind, ids: it.map((x) => x.id), title: KINDS[g.kind],
          body: `Your rent of ${money(total)} for ${it[0].place} ${dueWord}. Tap to see how to pay. If you have already paid, please ignore this.` };
      }
      const names = it.length <= 2 ? it.map((x) => x.name).join(' and ') : `${it[0].name}, ${it[1].name} and ${it.length - 2} more`;
      return {
        id: num(key), at: g.at, kind: g.kind, ids: it.map((x) => x.id),
        title: one ? `${KINDS[g.kind]}: ${it[0].name}` : `${KINDS[g.kind]}: ${it.length} tenants`,
        body: one
          ? `${money(it[0].amount)} for ${it[0].place} ${dueWord}. Tap to review and send a reminder.`
          : `${names}: ${money(total)} in total ${dueWord.replace(/^is /, '')}. Tap to review and send reminders.`,
      };
    });
  };

  /* ---------- Checklist for pop-ups from the networks (Android app) ----------
     A pop-up is only read as a payment when it passes every check for the network that sent it:
     - Sender: named Airtel Money (any spelling or capitals), MoMo / MTN, or Zamtel. Never a phone number.
     - Airtel Money: the message starts "You have received". This covers Airtel → Airtel ("… from 770000222
       JOHN PHIRI …", matched by the number) and MTN → Airtel ("… from Ruth Tembo. Txn. ID …", matched
       by the name). The second message of an MTN → Airtel transfer ("Money received … from 0245971 NFS
       SETTLEMENT ACCOUNT …") is ignored, so the money is counted once.
     - MTN MoMo: the message starts "Y'ello" (or Yello / Yellow), then "You have received".
     - Zamtel: a "received" message with an amount.
     - Settlement accounts and anything about money sent, airtime, bundles or balances are ignored.
     The wallet recorded is the network that sent the pop-up. */
  LH.senderNet = function (from) {
    const f = String(from || '');
    if (!/[a-z]/i.test(f)) return null; // a phone number can be anyone
    if (/airtel/i.test(f)) return 'Airtel';
    if (/zamtel|kwacha/i.test(f)) return 'Zamtel';
    if (/momo|mtn/i.test(f)) return 'MTN';
    return null;
  };
  LH.readPaymentPopup = function (from, body) {
    const net = LH.senderNet(from);
    const s = String(body || '').replace(/\s+/g, ' ').trim();
    if (!net || !s) return [];
    if (/settlement/i.test(s)) return [];
    if (net === 'Airtel' && !/^you have received\b/i.test(s)) return [];
    if (net === 'MTN' && !/^y\s?['’`]?\s?ello(w)?\b[\s.,!:;-]*you have received\b/i.test(s)) return [];
    // One pop-up is one payment: drop the "Y'ello." greeting so the parser sees one message.
    const r = LH.parseMoneySms(s.replace(/^y\s?['’`]?\s?ello(w)?\b[\s.,!:;-]*/i, ''));
    return r.slice(0, 1).map((m) => Object.assign(m, { net }));
  };
  // A name in a message matches a tenant when it is the same words (any order, any capitals).
  LH.sameName = function (a, b) {
    const w = (x) => String(x || '').toLowerCase().replace(/[^a-z' -]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
    return !!w(a) && w(a) === w(b);
  };

  /* ---------- Money SENT (the tenant's phone) ----------
     When a tenant pays rent, their own MTN MoMo / Airtel Money / Zamtel pop-up says the money was sent,
     and to whom: "You have sent Money to HAGGAI MUKONKA on 0763000333.Amount K10. Txn. ID : MP2612…",
     "You have transferred 1.00 ZMW to Mary Banda (260765000111) … Financial Transaction ID: 1108…".
     The first check is the name it went to: it must be the landlord's (LH.paidToLandlord). */
  LH.parseSentSms = function (text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    // "Payment of ZMW 1.00 to AIRTEL NFS successful" (MTN) and "Payment of ZMW 300.00 Till Number …" (Airtel): to another network.
    if (!/\b(you have sent|you have transferred|you have paid|sent to|transferred to|money sent|payment of (?:ZMW|ZK|K)\s?[\d,.]+ (?:to|till number))\b/i.test(s)) return null;
    if (/\b(failed|unsuccessful|not successful|declined|insufficient)\b/i.test(s)) return null;
    if (/\b(you have received|money received|received from|airtime|bundle|withdraw|cash ?out)\b/i.test(s)) return null;
    // Amount: K10, ZMW 1,000.00, or 1.00 ZMW; never a balance or a fee.
    let amount = null; const re = /(?:\b(?:ZMW|ZK)\s?|\bK\s?)([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s?(?:ZMW|ZK)\b/gi; let m;
    while ((m = re.exec(s))) {
      const before = s.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
      if (/bal|balance|fee|charge|levy|tax/.test(before)) continue;
      amount = Number((m[1] || m[2]).replace(/,/g, '')); break;
    }
    if (!(amount > 0)) return null;
    // Who it went to: the words after "to", before their number, "on", "(" or the end of the sentence.
    const toPart = (s.match(/\bto\b\s+(.*?)(?=\bfrom your\b|\bAmount\b|\bTxn\b|\bTrans\b|\bTransaction\b|\bFinancial\b|\bRef\b|\bYour\b|$)/i) || [])[1] || '';
    const FULL = /(?:\+?260|\b0)[\s-]?(?:9[5-7]|7[5-7]|57)(?:[\s-]?\d){7}(?!\d)/, BARE = /\b(?:9[5-7]|7[5-7]|57)\d{7}\b/;
    const ph = toPart.match(FULL) || toPart.match(BARE);
    const words = toPart.replace(/\(?\+?\d[\d\s-]*\)?/g, ' ').replace(/\bon\b.*$/i, ' ').split(/[.,;:]/)[0];
    let name = (words.match(/[A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,4}/) || [''])[0].replace(/\s+(on|at|via|the)$/i, '').trim() || null;
    // MTN to another network goes "to AIRTEL NFS", with a person's name in "Message:- RUTH TEMBO,Rent". It doesn't say whose name that is.
    let nameUnsure = false;
    if (/\bNFS\b|settlement/i.test(words)) { name = ((s.match(/\bMessage\s*:\s*-\s*([A-Za-z][A-Za-z' -]{1,60}?)\s*[,.]/i) || [])[1] || '').trim() || null; nameUnsure = !!name; }
    // Transaction ID (cut at the next sentence: "N10003.Your" → "N10003").
    const idm = s.match(/(?:Financial Transaction I[Dd]|Transaction\s*I[Dd]|Trans\.?\s*I[Dd]|Txn\.?\s*I[Dd]|TID|Ref(?:erence)?)\s*[:#.]?\s*:?\s*([A-Za-z0-9][A-Za-z0-9.\-]{3,})/i);
    let ref = null;
    if (idm) { const parts = idm[1].split('.'); const keep = []; for (const p of parts) { if (!p || !/\d/.test(p)) break; keep.push(p); } ref = (keep.join('.') || '').toUpperCase() || null; }
    if (!ref) { const z = s.match(/\b(?:(?:Txn|Trans|Transaction)\.?\s*I[Dd]|Ref)\s*:\s*([A-Z]{6,14})\b/); if (z) ref = z[1]; } // Zamtel: "Txn ID: BBTGXXLP" // IDs are capitals; some phones show pop-ups in small letters
    const dt = s.match(/(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    const date = dt ? (dt[1] ? `${dt[1]}-${dt[2]}-${dt[3]}` : `${dt[6]}-${String(dt[5]).padStart(2, '0')}-${String(dt[4]).padStart(2, '0')}`) : null;
    return { amount, toName: name, nameUnsure, toPhone: ph ? LH.cleanPhone(ph[0]) : null, ref, date };
  };
  // A pop-up on the tenant's phone: only from MoMo / Airtel / Zamtel themselves.
  LH.readSentPopup = function (from, body) {
    const net = LH.senderNet(from);
    if (!net) return null;
    const m = LH.parseSentSms(body);
    return m ? Object.assign(m, { net }) : null;
  };
  // Was it sent to the landlord? The name must be the landlord's own, or a name the landlord saved as the
  // one their line is registered in (e.g. "H MUKONKA"). All of that name's words must be there.
  LH.paidToLandlord = function (m, names) {
    if (!m || !m.toName) return false;
    // Initials count as words ("H MUKONKA"); a name needs two words or more, one of them a real name.
    const words = (x) => String(x || '').toLowerCase().replace(/[^a-z' -]/g, ' ').split(/\s+/).filter(Boolean);
    const got = new Set(words(m.toName));
    return (names || []).some((n) => { const w = words(n); return w.length >= 2 && w.some((x) => x.length >= 3) && w.every((x) => got.has(x)); });
  };

  /* ---------- Pay links: what the tenant says they sent, against what the landlord got ----------
     The tenant pastes their "sent" SMS on the pay link; the landlord checks it against their own
     "received" SMS. Between networks the names, numbers and IDs don't line up (each network makes
     its own transaction ID, MTN → Airtel arrives "from 0245971 NFS SETTLEMENT ACCOUNT", Airtel → MTN
     has no number), so the match is the amount and the time, with the ID only on the same network.
     Wording (made-up names and numbers):
       Airtel sent:     "You have sent Money to HAGGAI MUKONKA on 0763000333.Amount K10. Txn. ID : MP261210.1039.N10003…"
       MTN sent:        "You have transferred 1.00 ZMW to … at 2026-11-11 19:45:21 … Financial Transaction ID: 11000000001"
       MTN sent, other network:    "Y'ello. Payment of ZMW 1.00 to AIRTEL NFS successful at 2026-12-17 22:03:07.Message:- RUTH TEMBO,Rent.… Financial Transaction ID: 11000000951"
       Airtel sent, other network: also "Payment of ZMW 300.00 Till Number MNOWALLET NFS SETTLEMENT ACCOUNT.… TID : MP261217.2158.I60001", the same ID as its "You have sent Money to …"
       Airtel sent, Airtel:        "Money sent to MARY BANDA on 770000222.Amount ZMW 1.00.… TID: PP261215.1526.I80002"
       Zamtel sent (a draft, not yet seen on a phone): "You have sent ZMW 45.00 to JOHN PHIRI - 0977000111 (Airtel Money) on 17/12/2026 at 22:03. Fee: … Ref: …"
       Airtel received: "You have received ZMW 126.00 from 770000222 JOHN PHIRI.… TID: PP261116.1211.B10001."
       MTN received:    "Yello.You have received ZMW 1100.00 from Peter Zulu on your mobile money account at 2026-11-17 11:22:15…"
       MTN via NFS:     "Yello.You have received ZMW 30.00 from Airtel NFS - Ruth Tembo (XXXXXXX0333) … at 2026-12-13T13:40:44.830.
                         Message from sender: MP261213.1340.H10003. Financial Transaction ID: 11000000003" (MP… is the sender's own Airtel ID),
                         and again as "… from AIRTEL NFS  on your mobile money account at …" with the same Financial Transaction ID
       Zamtel received: "Dear JOHN PHIRI, you have received ZMW 45.00 from mary banda - 970000444 on 04-11-2026 22:57:02 under Txn ID: BBTGXXLP.…"
       Airtel, other networks and banks: "You have received K155 from RUTH TEMBO. Txn. ID: CI261213.1317.G10001. Reason: …", with a second one:
       Airtel via NFS:  "Money received ZMW 600.00 from 0245971 NFS SETTLEMENT ACCOUNT.… TID: CI261117.1413.J10002"
     Every Airtel ID carries its date and time: MP261210.1039 = 2026-12-10 10:39. */
  // "YYYY-MM-DD HH:MM" from a Zamtel "on 04-11-2026 22:57:02", an MTN "at 2026-11-17 11:22:15", or from an Airtel ID "CI261117.1413.…".
  LH.smsTime = function (text) {
    const s = String(text || '');
    let m = s.match(/\b(20\d{2})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4].padStart(2, '0')}:${m[5]}`;
    m = s.match(/\b[A-Z]{2}(\d{2})(\d{2})(\d{2})\.(\d{2})(\d{2})\.[A-Z0-9]+/i);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] < 24 && +m[5] < 60) return `20${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
    m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\s+(?:at\s+)?(\d{1,2}):(\d{2})/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')} ${m[4].padStart(2, '0')}:${m[5]}`;
    return null;
  };
  // The network that wrote a message, from its wording or the shape of its transaction ID.
  LH.textNet = function (text, ref) {
    const s = String(text || '');
    if (/financial transaction id|momo from mtn/i.test(s)) return 'MTN'; // it may also say "from Airtel NFS"
    if (/^[A-Z]{2}\d{6}\.\d{4}\./i.test(ref || '')) return 'Airtel';
    // Zamtel names the network it went to, "… - 0977000111 (Airtel Money) on 17/12/2026 at 22:03": only Zamtel puts the date there.
    if (/\byou have sent (?:ZMW|ZK|K)\s?[\d,.]+ to .{3,120}? on \d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/i.test(s.replace(/\s+/g, ' '))) return 'Zamtel';
    if (/\bairtel\b/i.test(s)) return 'Airtel';
    if (/\b(momo|mtn)\b|y\s?['’`]?\s?ello|financial transaction id/i.test(s)) return 'MTN';
    if (/zamtel|kwacha/i.test(s)) return 'Zamtel';
    return null;
  };
  // Read any pasted money message, sent or received. Nothing about who sent the SMS is known here.
  LH.readMoneyText = function (text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    const sent = LH.parseSentSms(s);
    if (sent) {
      return { kind: 'sent', amount: sent.amount, ref: sent.ref, date: sent.date, time: LH.smsTime(s), net: LH.textNet(s, sent.ref),
        toName: sent.toName, nameUnsure: sent.nameUnsure, toPhone: sent.toPhone, toNet: sent.toPhone ? LH.network(sent.toPhone) : null };
    }
    const nfs = /\bNFS\b|settlement/i.test(s);
    const got = LH.parseMoneySms(s.replace(/^y\s?['’`]?\s?ello(w)?\b[\s.,!:;-]*/i, '').replace(/^money received\b/i, 'received'))[0];
    if (!got) return null;
    const time = LH.smsTime(s);
    return { kind: 'received', amount: got.amount, ref: got.ref || null, date: got.date || (time && time.slice(0, 10)), time,
      net: got.net || LH.textNet(s, got.ref), name: got.name || null, phone: got.phone || null, nfs,
      tail: (s.match(/\(X{3,}(\d{3,4})\)/i) || [])[1] || null, // "(XXXXXXX0333)": the end of the sender's number
      senderRef: ((s.match(/Message from sender:\s*([A-Z]{2}\d{6}\.\d{4}\.[A-Z0-9]+)/i) || [])[1] || '').toUpperCase() || null };
  };
  const minutes = (t) => { const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) / 60000 : null; };
  LH.SMS_WINDOW = 30; // minutes between what the tenant says and the message on the landlord's phone
  // Two names for one person: every word of the shorter is in the longer ("Mary Phiri", "PHIRI MARY GRACE").
  const nameFits = (a, b) => {
    const words = (x) => String(x || '').toLowerCase().replace(/[^a-z' -]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
    const x = words(a), y = words(b), few = x.length < y.length ? x : y, all = few === x ? y : x;
    return few.length > 1 && few.every((w) => all.includes(w));
  };
  // Does the message name this tenant? ok: true yes · false someone else · null it doesn't say.
  const senderOf = (got, names, phones) => {
    if (got.phone && phones.some((x) => LH.cleanPhone(x) === LH.cleanPhone(got.phone))) return { ok: true, text: 'Sent from their number' };
    if (got.name && names.some((x) => nameFits(x, got.name))) return { ok: true, text: `Sent by ${got.name}` };
    if (got.tail && phones.some((x) => LH.cleanPhone(x).endsWith(got.tail))) return { ok: true, text: `Sent from a number ending ${got.tail}, like theirs` };
    if (got.name || got.phone) return { ok: false, text: `Sent by ${got.name || LH.prettyPhone(got.phone)}, not a name or number you have for them` };
    return { ok: null, text: got.nfs ? 'Came through NFS from another network, so no sender name or number' : 'The message does not say who sent it' };
  };
  /* claim: what the tenant sent { amount, time, date, ref, net, fromPhone, names, phones }.
     got:   the landlord's received message, from LH.readMoneyText.
     → { verdict: 'match' | 'differs' | 'unsure', checks: [{ what, ok: true | false | null, text }] } */
  LH.matchPayment = function (claim, got) {
    const checks = [];
    if (!claim || !got) return { verdict: 'unsure', checks };
    if (got.kind === 'sent') {
      checks.push({ what: 'kind', ok: false, text: 'This is a message about money sent, not received. Paste the message your phone got.' });
      return { verdict: 'differs', checks };
    }
    const amtOk = Math.abs(Number(claim.amount) - Number(got.amount)) < 0.005;
    checks.push({ what: 'amount', ok: amtOk, text: amtOk ? `Same amount, ${LH.money(got.amount)}` : `Amount differs: they sent ${LH.money(claim.amount)}, you got ${LH.money(got.amount)}` });
    // The same ID on both messages settles it: on one network, or the sender's Airtel ID that MTN passes on.
    const up = (x) => String(x || '').toUpperCase();
    let refOk = null;
    if (claim.ref && got.senderRef && claim.net === 'Airtel') refOk = up(claim.ref) === up(got.senderRef);
    else if (claim.ref && got.ref && claim.net && claim.net === got.net && !got.nfs) refOk = up(claim.ref) === up(got.ref);
    if (refOk !== null) checks.push({ what: 'ref', ok: refOk, text: refOk ? 'Same transaction ID' : 'Different transaction ID' });
    let timeOk = null;
    const a = minutes(claim.time), b = minutes(got.time);
    if (claim.time && got.time && a !== null && b !== null) {
      const gap = Math.abs(a - b);
      timeOk = gap <= LH.SMS_WINDOW ? true : gap <= 180 || refOk ? null : false;
      checks.push({ what: 'time', ok: timeOk, text: gap <= 1 ? 'Same time' : gap < 60 ? `Times ${gap} minutes apart` : gap <= 180 ? `Times ${Math.round(gap / 6) / 10} hours apart` : `Different times: ${claim.time} and ${got.time}` });
    } else {
      const da = claim.date || (claim.time && claim.time.slice(0, 10)), db = got.date || (got.time && got.time.slice(0, 10));
      if (da && db) { const gap = Math.abs(minutes(da) - minutes(db)) / 1440; timeOk = gap <= 1 || refOk ? null : false; checks.push({ what: 'time', ok: timeOk, text: gap === 0 ? 'Same day (no time to compare)' : gap <= 1 ? 'A day apart' : `Different days: ${da} and ${db}` }); }
    }
    const names = (claim.names || []).filter(Boolean), phones = [claim.fromPhone, ...(claim.phones || [])].filter(Boolean);
    let who = null;
    if (names.length || phones.length || got.nfs) {
      const w = names.length || phones.length ? senderOf(got, names, phones) : senderOf({ nfs: true }, [], []);
      who = w.ok; checks.push({ what: 'sender', ok: w.ok === true ? true : null, text: w.text });
    }
    const bad = checks.some((c) => c.ok === false);
    // Someone else's name on it isn't wrong (a relative may pay), but the landlord should look.
    const verdict = bad ? 'differs' : amtOk && (refOk === true || (timeOk === true && who !== false)) ? 'match' : 'unsure';
    return { verdict, checks };
  };
  /* The networks' "money received" SMS on the landlord's phone ({ from, body, date in ms }), read and ready to
     compare. Only from Airtel Money, MTN MoMo and Zamtel: by the sender's name, or by their exact wording when the
     phone shows another name or a short code. Airtel and MTN can send two messages for one
     payment, with the same transaction ID: they are kept together, the one naming the sender first. */
  // Which network wrote this, by its fixed wording and transaction ID? For when the phone shows another sender name.
  LH.formatNet = function (body) {
    const s = String(body || '').replace(/\s+/g, ' ').trim();
    if (/^(?:y\s?['’`]?\s?ello(?:w)?\b[\s.,!:;-]*)?you have received (?:ZMW|K)\s?[\d,.]+ from .*mobile money account.*Financial Transaction ID:\s*\d{6,}/i.test(s)) return 'MTN';
    if (/^(?:you have|money) received (?:ZMW|K)\s?[\d,.]+ from .*\b(?:TID|Txn\.? ID)\s*:\s*[A-Z]{2}\d{6}\.\d{4}\.[A-Z0-9]+/i.test(s)) return 'Airtel';
    if (/^dear .*you have received (?:ZMW|K)\s?[\d,.]+ from .*under Txn ID:\s*[A-Z0-9]{6,}/i.test(s)) return 'Zamtel';
    return null;
  };
  // A person's phone number is never a network, whatever the message says.
  const smsNet = (m) => LH.senderNet(m.from) || (/[a-z]/i.test(m.from || '') || /^\s*\d{2,6}\s*$/.test(m.from || '') ? LH.formatNet(m.body) : null);
  const readInbox = (messages) => {
    const two = (n) => String(n).padStart(2, '0'), byRef = {}, out = [], seen = new Set();
    (messages || []).forEach((m) => {
      const net = smsNet(m);
      if (!net || seen.has(m.body) || !/\b(you have received|money received)\b/i.test(String(m.body).replace(/\s+/g, ' '))) return;
      seen.add(m.body);
      const got = LH.readMoneyText(m.body);
      if (!got || got.kind !== 'received') return;
      const d = new Date(m.date);
      got.net = net;
      if (!got.time) { got.time = `${LH.iso(d)} ${two(d.getHours())}:${two(d.getMinutes())}`; got.date = got.date || LH.iso(d); }
      const x = { from: m.from, body: m.body, date: m.date, got, also: [] };
      const key = got.ref && `${net}|${got.ref.toUpperCase()}|${got.amount}`, y = key && byRef[key];
      if (!y) { if (key) byRef[key] = x; out.push(x); return; }
      const better = !(y.got.name || y.got.phone) && (got.name || got.phone);
      y.also.push(better ? y.body : x.body);
      const g = better ? got : y.got, o = better ? y.got : got;
      if (better) { y.body = x.body; y.from = x.from; y.date = x.date; }
      y.got = Object.assign({}, g, { tail: g.tail || o.tail, senderRef: g.senderRef || o.senderRef, nfs: g.nfs || o.nfs });
    });
    return out;
  };
  /* Check in the Android app: the message for a payment the tenant reported. Same amount, and within 30 minutes of
     when they paid (or the very same transaction ID). Then, the first of these that finds any:
       1. the same transaction ID   2. the tenant's own name or number   3. amount and time alone
     If two or more are left, none is called a match: the landlord chooses.
     o.used(got) → true when a message already paid another rent. o.wide: the day before to the day after instead. */
  LH.findPaymentSms = function (claim, messages, o) {
    const opt = o || {}, rank = { match: 0, unsure: 1, differs: 2 };
    const at = minutes(claim.time), day = minutes(claim.date || String(claim.time || '').slice(0, 10));
    const ok = (x, what) => x.result.checks.some((c) => c.what === what && c.ok === true);
    let list = readInbox(messages).filter((x) => Math.abs(x.got.amount - claim.amount) < 0.005).map((x) => {
      const t = minutes(x.got.time), days = day === null ? 0 : Math.abs(minutes(x.got.time.slice(0, 10)) - day) / 1440;
      const result = LH.matchPayment(claim, x.got), gap = at === null ? days * 1440 : Math.abs(t - at);
      return Object.assign(x, { result, gap, near: opt.wide ? days <= 1 : at === null ? days === 0 : gap <= LH.SMS_WINDOW });
    }).filter((x) => x.near || ok(x, 'ref'));
    const only = (f) => { const some = list.filter(f); if (some.length) list = some; return some.length > 0; };
    if (!only((x) => ok(x, 'ref')) && !opt.wide) {
      if (opt.used) only((x) => !opt.used(x.got));
      only((x) => x.result.verdict !== 'differs');
      only((x) => ok(x, 'sender'));
    }
    if (list.length > 1) list.forEach((x) => { if (x.result.verdict === 'match' && !ok(x, 'ref')) { x.result.verdict = 'unsure'; x.result.checks.push({ what: 'many', ok: null, text: `${list.length} messages fit. Choose the right one` }); } });
    return list.sort((a, b) => rank[a.result.verdict] - rank[b.result.verdict] || a.gap - b.gap).slice(0, opt.max || 3);
  };
  /* The landlord looks for a tenant's rent without the tenant reporting anything.
     q: { amounts: [what they may have paid], phones: [their lines], names: [their names], skip(got) → true to leave one out }.
     Kept: the same amount, or any amount from their own line or name (a part payment). When the message doesn't say who
     sent it, it rests on the amount and the landlord's own look at the time. */
  LH.findTenantSms = function (q, messages, max) {
    const rank = { match: 0, unsure: 1, differs: 2 };
    return readInbox(messages).map((x) => {
      const got = x.got, amtOk = q.amounts.some((a) => Math.abs(a - got.amount) < 0.005), w = senderOf(got, q.names, q.phones);
      if (!(amtOk || w.ok) || (q.skip && q.skip(got))) return null;
      const checks = [{ what: 'amount', ok: amtOk ? true : null, text: amtOk ? `Same amount, ${LH.money(got.amount)}` : `${LH.money(got.amount)}, not the full ${LH.money(q.amounts[0])}` },
        { what: 'sender', ok: w.ok === true ? true : null, text: w.text }];
      return Object.assign(x, { result: { verdict: amtOk && w.ok ? 'match' : w.ok === false ? 'differs' : 'unsure', checks } });
    }).filter(Boolean).sort((a, b) => rank[a.result.verdict] - rank[b.result.verdict] || b.date - a.date).slice(0, max || 3);
  };
  // A random, unguessable code for a tenant's pay link (22 letters and digits).
  LH.payToken = function () {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // 56 letters; bytes from 224 up are skipped so every letter is equally likely
    const out = [];
    while (out.length < 22) { const b = new Uint8Array(32); (window.crypto || globalThis.crypto).getRandomValues(b); for (const x of b) if (x < 224 && out.length < 22) out.push(abc[x % 56]); }
    return out.join('');
  };

  /* ---------- Messages ---------- */
  /* Every message to tenants is written formally and signed by the property's management
     ("Kabulonga Flats Management"), never with the landlord's own name. */
  LH.reminderText = function (o) {
    const d = LH.fmtFormal(o.due);
    const sign = o.signoff || 'The Management';
    return `Dear ${o.name},\n\nRE: RENT ${o.late ? 'OVERDUE' : 'REMINDER'} – ${o.unit.toUpperCase()}\n\nThis is a reminder that your rent of ${o.amount} ${o.late ? `was due on ${d} and is now overdue` : `is due on ${d}`}. Kindly make payment by MTN MoMo or Airtel Money to ${o.phone}.\n\nIf you have already made this payment, please disregard this message.${o.link ? `\n\nOptional: to have your payment confirmed sooner, you may tap the link below after paying and paste the message MTN or Airtel sent you:\n\n${o.link}` : ''}\n\nYours faithfully,\n${sign}`;
  };

  // Placeholders filled in by the app: {tenant} {unit} {amount} {due} {phone} {signoff}.
  LH.templates = [
    { id: 'general', name: 'General', title: '', body: 'Dear Tenant,\n\n\n\nYours faithfully,\n{signoff}' },
    {
      id: 'service', name: 'Water / power',
      title: 'Notice: water interruption on [day]',
      body: 'Dear Tenants,\n\nRE: SCHEDULED WATER INTERRUPTION\n\nPlease be advised that Lusaka Water Supply and Sanitation Company (LWSC) has notified us of a scheduled water interruption on [day], from [start time] to [end time].\n\nYou are kindly advised to store sufficient water in advance.\n\nWe apologise for any inconvenience caused and thank you for your cooperation.\n\nYours faithfully,\n{signoff}',
    },
    {
      id: 'increase', name: 'Rent increase',
      title: 'Notice of rent review',
      body: 'Dear Tenant,\n\nRE: NOTICE OF RENT REVIEW\n\nPlease be advised that, in accordance with the terms of your tenancy agreement, the monthly rent for your unit will be revised from [current rent] to [new rent] with effect from [date].\n\nKindly ensure that all payments due from that date reflect the revised amount.\n\nShould you have any queries, please contact the management office on {phone}.\n\nYours faithfully,\n{signoff}',
    },
    {
      id: 'late', name: 'Late payment',
      title: 'Notice of rent arrears',
      body: 'Dear {tenant},\n\nRE: OUTSTANDING RENT – {unit}\n\nOur records indicate that rent of {amount} for {unit} has been outstanding since {due}.\n\nYou are kindly requested to settle the outstanding amount by [date]. If you are unable to do so, please contact the management office on {phone} to agree a payment arrangement.\n\nIf you have already made this payment, please disregard this notice.\n\nYours faithfully,\n{signoff}',
    },
    {
      id: 'vacate', name: 'Notice to vacate',
      title: 'Notice to vacate',
      body: 'Dear {tenant},\n\nRE: NOTICE TO VACATE – {unit}\n\nThis letter serves as formal notice that you are required to vacate {unit} on or before [date].\n\nReason: [reason]\n\nPlease arrange a handover inspection with the management office before you move out, so that your deposit can be assessed and settled.\n\nYours faithfully,\n{signoff}',
    },
  ];

  /* ---------- Demo data (built relative to today so it always looks current) ---------- */
  LH.seed = function (today) {
    const y = today.getFullYear(), m = today.getMonth();
    const mo = (k, day = 1) => LH.iso(new Date(y, m - k, day));
    const tsm = m - (m % 4);
    const termStart = (k) => LH.iso(new Date(y, tsm - 4 * k, 1));

    const state = {
      version: 1,
      landlord: {
        id: 'L1', name: 'Haggai Mukonka', phone: '0966123456', email: 'haggai.mukonka@example.com',
        business: 'Mukonka Properties',
        payout: '0966123456', joined: mo(30),
      },
      caretakers: [
        { id: 'C1', name: 'Esther Mumba', phone: '0977345120', propertyIds: ['P1', 'P2'], since: mo(10) },
      ],
      properties: [
        { id: 'P1', name: 'Kabulonga Flats', area: 'Kabulonga, Lusaka', kind: 'flats' },
        { id: 'P2', name: 'Mutende Student Lodge', area: 'Kalingalinga, Lusaka', kind: 'boarding' },
        { id: 'P3', name: 'Parklands House', area: 'Parklands, Kitwe', kind: 'house' },
        { id: 'P4', name: 'Cairo Road Shops', area: 'Cairo Road, Lusaka', kind: 'shops' },
      ],
      units: [
        { id: 'U1', propertyId: 'P1', label: 'Flat 1', rent: 5500, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U2', propertyId: 'P1', label: 'Flat 2', rent: 5500, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U3', propertyId: 'P1', label: 'Flat 3', rent: 4800, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U4', propertyId: 'P1', label: 'Flat 4', rent: 4800, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U5', propertyId: 'P1', label: 'Flat 5', rent: 6500, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U6', propertyId: 'P1', label: 'Flat 6', rent: 6500, service: 350, serviceName: 'Water & security', period: 'month' },
        { id: 'U7', propertyId: 'P2', label: 'Room 1 · Bed A', rent: 3200, service: 0, period: 'term' },
        { id: 'U8', propertyId: 'P2', label: 'Room 1 · Bed B', rent: 3200, service: 0, period: 'term' },
        { id: 'U9', propertyId: 'P2', label: 'Room 2 · Bed A', rent: 3200, service: 0, period: 'term' },
        { id: 'U10', propertyId: 'P2', label: 'Room 2 · Bed B', rent: 3200, service: 0, period: 'term' },
        { id: 'U11', propertyId: 'P2', label: 'Room 3 · Bed A', rent: 3500, service: 0, period: 'term' },
        { id: 'U12', propertyId: 'P2', label: 'Room 3 · Bed B', rent: 3500, service: 0, period: 'term' },
        { id: 'U13', propertyId: 'P3', label: 'Main house', rent: 7500, service: 0, period: 'month' },
        { id: 'U14', propertyId: 'P4', label: 'Shop 1', rent: 9000, service: 500, serviceName: 'Security & cleaning', period: 'month' },
        { id: 'U15', propertyId: 'P4', label: 'Shop 2', rent: 9000, service: 500, serviceName: 'Security & cleaning', period: 'month' },
        { id: 'U16', propertyId: 'P4', label: 'Shop 3', rent: 7500, service: 500, serviceName: 'Security & cleaning', period: 'month' },
      ],
      tenants: [
        { id: 'T1', name: 'Chanda Mulenga', phone: '0965123344', unitId: 'U1', since: mo(14), dueDay: 1, deposit: 5500, p: 'ontime' },
        { id: 'T2', name: 'Natasha Phiri', phone: '0971882301', unitId: 'U2', since: mo(9), dueDay: 1, deposit: 5500, p: 'partial' },
        { id: 'T3', name: 'Bwalya Mwansa', phone: '0954410987', unitId: 'U3', since: mo(20), dueDay: 1, deposit: 4800, p: 'late' },
        { id: 'T4', name: 'Mutinta Hamoonga', phone: '0762231190', unitId: 'U4', since: mo(6), dueDay: 5, deposit: 4800, p: 'ontime' },
        { id: 'T5', name: 'Joseph Tembo', phone: '0979021876', unitId: 'U5', since: mo(2), dueDay: 1, deposit: 6500, p: 'ahead' },
        { id: 'T6', name: 'Lubinda Akapelwa', phone: '0977112093', unitId: 'U6', since: mo(16), dueDay: 1, deposit: 6500, p: 'arrears' },
        { id: 'T7', name: 'Kondwani Lungu', phone: '0961200455', unitId: 'U7', since: termStart(1), dueDay: 7, deposit: 0, p: 'ontime' },
        { id: 'T8', name: 'Mwape Kasonde', phone: '0778834521', unitId: 'U8', since: termStart(1), dueDay: 7, deposit: 0, p: 'partial' },
        { id: 'T9', name: 'Precious Nkhoma', phone: '0965509871', unitId: 'U9', since: termStart(2), dueDay: 7, deposit: 0, p: 'ontime' },
        { id: 'T10', name: 'Daliso Mbewe', phone: '0975567012', unitId: 'U10', since: termStart(1), dueDay: 7, deposit: 0, p: 'late' },
        { id: 'T11', name: 'Kelvin Chileshe', phone: '0963378800', unitId: 'U13', since: mo(30), dueDay: 25, deposit: 7500, p: 'ontime' },
        { id: 'T12', name: 'Mutale Banda', phone: '0966540781', unitId: 'U14', since: mo(11), dueDay: 1, deposit: 18000, p: 'ontime' },
        { id: 'T13', name: 'Grace Zulu', phone: '0973301288', unitId: 'U15', since: mo(5), dueDay: 5, deposit: 9000, p: 'partial' },
      ],
      payments: [],
      notices: [
        { id: 'N1', title: 'Water interruption on Saturday', body: 'LWSC will work on the Kabulonga line this Saturday from 09:00 to 14:00. Please store enough water on Friday evening.\n\nThank you for your patience.\nHaggai Mukonka', audience: 'P1', channels: ['app', 'whatsapp'], date: LH.iso(LH.addDays(today, -3)) },
        { id: 'N2', title: 'Quiet hours during exams', body: 'From Monday, quiet hours are 21:00 to 06:00 every day until exams end. Please keep music low and use the study room for group work.\n\nGood luck with your exams.\nHaggai Mukonka', audience: 'P2', channels: ['app', 'sms'], date: LH.iso(LH.addDays(today, -9)) },
        { id: 'N3', title: 'Backup power for the borehole', body: 'The new solar backup is installed. During load-shedding the borehole pump and gate motor will keep running. Please switch off geysers when power returns to avoid tripping.\n\nHaggai Mukonka', audience: 'P1', channels: ['app', 'whatsapp'], date: LH.iso(LH.addDays(today, -24)) },
      ],
      requests: [
        { id: 'R1', tenantId: 'T2', category: 'Plumbing', text: 'Kitchen tap is leaking and the sink cupboard is getting wet.', status: 'open', date: LH.iso(LH.addDays(today, -4)) },
        { id: 'R2', tenantId: 'T7', category: 'Security', text: 'Window latch in Room 1 is broken and does not lock.', status: 'progress', date: LH.iso(LH.addDays(today, -6)) },
        { id: 'R3', tenantId: 'T1', category: 'Electrical', text: 'Security light at the gate is not working.', status: 'done', date: LH.iso(LH.addDays(today, -19)) },
      ],
      activity: [
        { id: 'A1', date: LH.iso(LH.addDays(today, -3)), who: 'Haggai Mukonka', text: 'Sent "Water interruption on Saturday" to Kabulonga Flats' },
        { id: 'A2', date: LH.iso(LH.addDays(today, -6)), who: 'Esther Mumba', text: 'Marked "Window latch in Room 1" as in progress' },
      ],
      reminders: { ...LH.REMIND_USUAL, v2: true, v3: true },
      remindedAt: {},
      receiptSeq: 0,
    };

    const methodFor = (t) => {
      const n = LH.network(t.phone);
      if (n === 'Zamtel') return { method: 'Cash', by: 'caretaker', byName: 'Esther Mumba' };
      return { method: LH.wallet(n), by: 'tenant', byName: t.name };
    };
    const ref = (method) => method === 'MTN MoMo' ? 'MP' + String(Math.floor(1e9 + Math.random() * 9e9))
      : method === 'Airtel Money' ? 'CI' + String(Math.floor(1e8 + Math.random() * 9e8)) : '';

    const pays = [];
    for (const t of state.tenants) {
      const u = state.units.find((x) => x.id === t.unitId);
      const ps = LH.periods(t, u, today);
      const n = ps.length;
      const pay = (amount, date) => {
        if (date > today) return;
        const mf = methodFor(t);
        pays.push({ id: LH.uid('p'), tenantId: t.id, amount, date: LH.iso(date), method: mf.method, by: mf.by, byName: mf.byName, ref: ref(mf.method), status: 'confirmed' });
      };
      ps.forEach((p, i) => {
        const k = n - 1 - i;
        switch (t.p) {
          case 'ontime': pay(p.amount, p.due); break;
          case 'late': if (k >= 1) pay(p.amount, LH.addDays(p.due, 7)); break;
          case 'partial': if (k >= 1) pay(p.amount, LH.addDays(p.due, -1)); else pay(Math.round(p.amount / 2), LH.addDays(p.due, 3)); break;
          case 'ahead': if (i === 0) pay(p.amount * 6, LH.parse(t.since)); break;
          case 'arrears': if (k >= 3) pay(p.amount, LH.addDays(p.due, 2)); else if (k === 2) pay(Math.round(p.amount / 2), LH.addDays(p.due, 10)); break;
        }
      });
      delete t.p;
    }
    pays.sort((a, b) => (a.date < b.date ? -1 : 1));
    pays.forEach((p) => { state.receiptSeq++; p.receipt = `LH-${p.date.slice(0, 4)}-${pad(state.receiptSeq, 4)}`; });
    state.payments = pays;

    // A Zamtel tenant paid the landlord's own number and is waiting for confirmation.
    state.payments.push({
      id: 'pPending1', tenantId: 'T3', amount: 2000, date: LH.iso(LH.addDays(today, -1)), method: 'Zamtel Kwacha',
      by: 'tenant', byName: 'Bwalya Mwansa', ref: 'ZK48211907', status: 'pending', proof: 'zamtel-confirmation.jpg',
      note: 'Sent to your 096 number. Balance next week.',
    });
    state.deductions = LH.seedDeductions(state, today);
    LH.migrate(state); // rooms and tenancies for the sample data
    return state;
  };

  /* ---------- Deductions: money taken out of collected rent ---------- */
  LH.DEDUCTION_REASONS = ['Repairs', 'Caretaker pay', 'Mobile money fees', 'Utilities', 'Rent discount', 'Agent commission', 'Other'];

  // Sample history: caretaker pay each month, mobile-money fees on wallet payments, and the odd repair.
  LH.seedDeductions = function (state, today) {
    const out = [];
    const first = state.payments.reduce((d, p) => (p.date < d ? p.date : d), LH.iso(today));
    const start = LH.parse(first);
    const repairs = [
      ['P1', 850, 'Replaced gate motor fuse'], ['P3', 2400, 'Fixed roof leak in the main bedroom'], ['P1', 1200, 'Plumber: blocked drain, Flat 4'],
      ['P2', 600, 'New locks, Room 2'], ['P1', 3100, 'Borehole pump service'], ['P3', 950, 'Repainted the front wall'],
    ];
    let i = 0;
    for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= today; d = new Date(d.getFullYear(), d.getMonth() + 1, 1), i++) {
      const y = d.getFullYear(), m = d.getMonth();
      const day = (n) => { const x = new Date(y, m, n); return x > today ? today : x; };
      for (const c of state.caretakers) {
        if (LH.iso(d) >= c.since.slice(0, 8) + '01') out.push({ id: LH.uid('d'), propertyId: c.propertyIds[0], amount: 1500, reason: 'Caretaker pay', note: c.name, date: LH.iso(day(28)) });
      }
      const wallet = state.payments.filter((p) => p.status === 'confirmed' && /MoMo|Airtel/.test(p.method) && LH.parse(p.date).getFullYear() === y && LH.parse(p.date).getMonth() === m);
      const fee = Math.round(wallet.reduce((s, p) => s + p.amount, 0) * 0.01);
      if (fee > 0) out.push({ id: LH.uid('d'), propertyId: '', amount: fee, reason: 'Mobile money fees', note: `1% on ${wallet.length} payment${wallet.length === 1 ? '' : 's'}`, date: LH.iso(day(new Date(y, m + 1, 0).getDate())) });
      if (i % 3 === 1) { const [pid, amount, note] = repairs[Math.floor(i / 3) % repairs.length]; out.push({ id: LH.uid('d'), propertyId: pid, amount, reason: 'Repairs', note, date: LH.iso(day(14)) }); }
    }
    return out.filter((x) => x.date <= LH.iso(today));
  };

  /* ---------- Rent record, for a tenant's rent reference ----------
     Looks at every rent period that has already fallen due and, spending the tenant's confirmed
     payments oldest first, finds the day each one was paid in full. "On time" means paid in full
     by the due date, with a few days' grace, because mobile money and bank transfers can take a
     day or two to show. Only payments the landlord recorded or confirmed count. */
  LH.REF_GRACE_DAYS = 3;
  // Payments that really stand: without the corrected ones and their correcting entries (docs.js).
  LH.standing = function (pays) {
    const off = new Set(pays.filter((p) => p.kind === 'correction').map((p) => p.corrects));
    return pays.filter((p) => p.kind !== 'correction' && !off.has(p.id));
  };
  LH.rentRecord = function (state, t, today) {
    const ctn = LH.currentTenancy(state, t);
    const u = (ctn && LH.spaceOf(state, ctn)) || state.units.find((x) => x.id === t.unitId);
    const due = LH.tenantPeriods(state, t, today).filter((p) => p.due <= today);
    const pays = LH.standing(state.payments).filter((p) => p.tenantId === t.id && p.status === 'confirmed')
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let i = 0, left = 0, lastDate = null;
    const periods = due.map((per) => {
      let need = per.amount;
      while (need > 0.001) {
        if (left <= 0.001) {
          if (i >= pays.length) break;
          left = pays[i].amount; lastDate = LH.parse(pays[i].date); i++;
        }
        const take = Math.min(need, left);
        need -= take; left -= take;
      }
      const paid = need <= 0.001;
      const onTime = paid && lastDate <= LH.addDays(per.due, LH.REF_GRACE_DAYS);
      return { label: per.label, due: per.due, amount: per.amount, paid, paidOn: paid ? lastDate : null, onTime,
        state: onTime ? 'ontime' : paid ? 'late' : 'unpaid' };
    });
    let streak = 0, best = 0;
    periods.forEach((p) => { streak = p.onTime ? streak + 1 : 0; best = Math.max(best, streak); });
    const word = u.period === 'term' ? 'term' : LH.every(ctn || t, u) === 1 ? 'month' : 'payment';
    return {
      periods, word,
      total: periods.length,
      onTime: periods.filter((p) => p.state === 'ontime').length,
      late: periods.filter((p) => p.state === 'late').length,
      unpaid: periods.filter((p) => p.state === 'unpaid').length,
      bestStreak: best,
      currentStreak: streak,
      totalPaid: pays.reduce((s, p) => s + p.amount, 0),
      since: LH.parse(((LH.tenanciesOf(state, t)[0] || {}).moveIn) || t.since),
    };
  };
  // A short code to quote when checking a reference, e.g. "R-7KQ2MD". The same tenant on the same
  // day always gets the same code.
  LH.referenceCode = function (t, today) {
    const s = `${t.id}|${t.since}|${LH.iso(today)}`;
    let h = 2166136261;
    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619) >>> 0; }
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let k = 0; k < 6; k++) { out += A[h % A.length]; h = Math.floor(h / A.length) || (h ^ 0x9e3779b9) >>> 0; }
    return 'R-' + out;
  };

  /* ---------- Sample messages for the demo ----------
     A late tenant saying when they'll pay, and a reply to a notice with the landlord's answer. */
  LH.seedMessages = function (state, today) {
    const out = [];
    const t3 = state.tenants.find((t) => t.id === 'T3'), t2 = state.tenants.find((t) => t.id === 'T2');
    const unitP = (t) => (state.units.find((u) => u.id === t.unitId) || {}).propertyId || '';
    const at = (days, h) => { const d = LH.addDays(today, days); d.setHours(h, 0, 0, 0); return d.getTime(); };
    if (t3) {
      let fri = LH.addDays(today, 1);
      while (fri.getDay() !== 5) fri = LH.addDays(fri, 1);
      out.push({ id: 'M1', tenantId: t3.id, propertyId: unitP(t3), from: 'tenant', about: 'rent', promise: LH.iso(fri),
        text: `Sorry for the delay with the rent. I get paid this week, so I'll pay on ${LH.fmtLong(fri)}.`, date: LH.iso(today), at: at(0, 8), read: false });
    }
    const n1 = state.notices.find((n) => n.id === 'N1');
    if (t2 && n1) {
      out.push({ id: 'M2', tenantId: t2.id, propertyId: unitP(t2), from: 'tenant', about: n1.id, promise: null,
        text: 'Thank you for letting us know. Will the water be back by Saturday evening?', date: LH.iso(LH.addDays(today, -2)), at: at(-2, 18), read: true });
      out.push({ id: 'M3', tenantId: t2.id, propertyId: unitP(t2), from: 'landlord', about: n1.id, promise: null,
        text: 'Yes, LWSC says it should be back by 15:00.', date: LH.iso(LH.addDays(today, -2)), at: at(-2, 19), read: true });
    }
    return out;
  };
})();
