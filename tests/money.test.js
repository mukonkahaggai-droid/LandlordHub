/* Tests for the money figures on Home, "See graphs of your money" (Collections) and "Who has not paid".
   The app's figures (core.js) are checked against a second calculation written here from the rules alone,
   on thousands of made-up landlords: rent rises, tenants paying every 1–12 months, student terms, moving
   rooms, moving out, part payments, payments not confirmed yet or rejected, and corrections.
   Run: node tests/money.test.js */
const assert = require('assert'), fs = require('fs'), path = require('path'), nodeCrypto = require('crypto');
global.window = {};
if (!global.crypto) global.crypto = nodeCrypto.webcrypto;
const run = (f) => new Function(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))();
run('core.js'); run('docs.js');
const LH = global.window.LH;

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
}
const d = (s) => LH.parse(s), iso = LH.iso;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.005, `${what}: app ${a}, check ${b}`);

/* ---------- The second calculation ----------
   Written from the rules, not from core.js:
   - Rent is charged per tenancy, from its first charged day to its last (or today), one charge per
     period: every N months from the first month, or per school term (January, May, September).
   - A charge is due on the due day of its first month (the last day in shorter months), never
     before the day charging started. Its amount is the rent in force on the 1st of that month, times
     the months it covers (a term's rent is already per term).
   - Confirmed payments (and corrections, which are negative) pay the charges off oldest first.
   - Late = charges whose due day is before today and are not fully paid. */
const monthNo = (x) => x.getFullYear() * 12 + x.getMonth();
const fromMonthNo = (n, day) => { const y = Math.floor(n / 12), m = n % 12, last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(Math.max(1, day || 1), last)); };
function rentOn(space, dayIso) {
  let r = { rent: Number(space.rent) || 0, service: Number(space.service) || 0 };
  [...(space.rates || [])].sort((a, b) => (a.from < b.from ? -1 : 1)).forEach((c) => { if (c.from <= dayIso) r = { rent: Number(c.rent) || 0, service: Number(c.service) || 0 }; });
  return r;
}
function chargesOf(state, t, today) {
  const out = [];
  state.tenancies.filter((tn) => tn.tenantId === t.id).forEach((tn) => {
    const space = state.units.find((u) => u.id === tn.unitId) || tn.space; if (!space) return;
    const from = tn.chargeFrom || tn.moveIn, to = tn.chargeTo || tn.moveOut || null;
    if (to && to < from) return;
    const start = d(from), stop = to && d(to) < today ? d(to) : today;
    const term = space.period === 'term';
    const step = term ? 4 : Math.max(1, Math.min(24, Math.round(Number(tn.every) || 1)));
    let n = monthNo(start); if (term) n -= n % 12 % 4;
    for (; n <= monthNo(stop); n += step) {
      let due = fromMonthNo(n, tn.dueDay); if (due < start) due = start;
      const r = rentOn(space, iso(fromMonthNo(n, 1)));
      out.push({ due, amount: (r.rent + r.service) * (term ? 1 : step), tenancyId: tn.id, propertyId: space.propertyId });
    }
  });
  return out.sort((a, b) => a.due - b.due);
}
function owed(state, t, today) {
  const charges = chargesOf(state, t, today);
  const paid = state.payments.filter((p) => p.tenantId === t.id && p.status === 'confirmed').reduce((s, p) => s + p.amount, 0);
  const charged = charges.reduce((s, c) => s + c.amount, 0);
  let left = paid, late = 0, oldestLate = null;
  charges.forEach((c) => {
    const cover = Math.min(Math.max(left, 0), c.amount); left -= cover;
    const unpaid = c.amount - cover;
    if (unpaid > 0.001 && c.due < today) { late += unpaid; if (!oldestLate) oldestLate = c.due; }
  });
  return { balance: charged - paid, late, daysLate: oldestLate ? Math.round((today - oldestLate) / 864e5) : 0 };
}
// Has some money gone onto the oldest charge not yet fully paid? (Part paid, when it isn't late.)
function paidOnOldest(state, t, today) {
  let left = state.payments.filter((p) => p.tenantId === t.id && p.status === 'confirmed').reduce((s, p) => s + p.amount, 0);
  for (const c of chargesOf(state, t, today)) {
    if (left >= c.amount - 0.001) { left -= c.amount; continue; }
    return left > 0;
  }
  return false;
}
function monthCheck(state, y, m, today) {
  const inMonth = (x) => x.getFullYear() === y && x.getMonth() === m;
  let expected = 0, received = 0, deductions = 0;
  state.tenants.forEach((t) => chargesOf(state, t, today).forEach((c) => { if (inMonth(c.due)) expected += c.amount; }));
  state.payments.forEach((p) => { if (p.status === 'confirmed' && inMonth(d(p.date))) received += p.amount; });
  (state.deductions || []).forEach((x) => { if (inMonth(d(x.date))) deductions += x.amount; });
  return { expected, received, deductions };
}

/* ---------- Made-up landlords ---------- */
let seed = 1;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const addDays = (s, n) => iso(LH.addDays(d(s), n));
function landlord(today) {
  const state = { properties: [{ id: 'P1', name: 'Flats', kind: 'flats' }, { id: 'P2', name: 'Lodge', kind: 'boarding' }], units: [], tenants: [], tenancies: [], payments: [], deductions: [], rooms: [] };
  const nUnits = int(1, 6);
  for (let i = 0; i < nUnits; i++) {
    const term = rnd() < 0.25;
    const u = { id: 'U' + i, propertyId: term ? 'P2' : 'P1', label: (term ? 'Bed ' : 'Flat ') + i, rent: pick([800, 1500, 2000, 2500.5, 3333.33, 0]), service: pick([0, 0, 150, 99.99]), period: term ? 'term' : 'month', rates: [] };
    if (rnd() < 0.35) LH.setRate(u, `${int(2025, 2027)}-${String(int(1, 12)).padStart(2, '0')}-01`, pick([1000, 2200, 2750.25]), u.service);
    state.units.push(u);
  }
  const start = d('2024-06-01'), span = LH.daysBetween(start, today);
  const nTen = int(0, 7);
  for (let i = 0; i < nTen; i++) {
    const u = pick(state.units), since = addDays('2024-06-01', int(0, Math.max(0, span - 1)));
    const t = { id: 'T' + i, name: 'Tenant ' + i, phone: '097000000' + i };
    state.tenants.push(t);
    LH.startTenancy(state, t, u.id, since, { dueDay: pick([1, 5, 15, 28, 29, 30, 31, int(1, 31)]), every: pick([1, 1, 1, 2, 3, 6, 12]), deposit: 0 });
    // Some move to another home, some move out, some come back.
    if (rnd() < 0.2) {
      const out = addDays(since, int(10, 300));
      if (d(out) < today) {
        LH.endTenancy(state, t, out);
        if (rnd() < 0.6) { const u2 = pick(state.units); LH.startTenancy(state, t, u2.id, addDays(out, int(0, 40)), { dueDay: int(1, 31), every: pick([1, 3]), deposit: 0 }); }
      }
    }
    if (rnd() < 0.15 && !t.ended) { const out = addDays(since, int(1, 400)); if (d(out) < today) LH.endTenancy(state, t, out); }
    // Payments: whole months, part payments, odd amounts, some not confirmed or rejected.
    const nPay = int(0, 14);
    for (let k = 0; k < nPay; k++) {
      const date = addDays(since, int(0, Math.max(0, LH.daysBetween(d(since), today))));
      if (d(date) > today) continue;
      const amount = pick([u.rent || 500, (u.rent || 500) * 2, 450, 1234.56, 0.5, 5000]);
      const status = rnd() < 0.85 ? 'confirmed' : pick(['pending', 'rejected']);
      const p = { id: `p${i}-${k}`, tenantId: t.id, date, amount, status, method: 'Cash', receipt: `LH-${date.slice(0, 4)}-${k}`, at: 1 };
      state.payments.push(p);
      if (status === 'confirmed' && rnd() < 0.08) state.payments.push(LH.correctionFor(p, 'Wrong amount', 'Landlord', 2));
    }
  }
  LH.migrate(state);
  const nDed = int(0, 4);
  for (let k = 0; k < nDed; k++) state.deductions.push({ id: 'd' + k, amount: pick([100, 250.5, 1200]), reason: 'Repairs', propertyId: pick(['', 'P1', 'P2']), date: addDays('2024-06-01', int(0, span)) });
  return state;
}

/* ---------- Fixed cases a landlord would recognise ---------- */
function oneFlat(o = {}) {
  const state = { units: [{ id: 'U1', propertyId: 'P1', label: 'Flat 1', rent: 2000, service: 0, period: 'month', ...o.unit }], payments: [], tenants: [], tenancies: [], deductions: [] };
  const t = { id: 'T1', name: 'Chanda', unitId: 'U1', since: '2026-09-01', dueDay: 5, every: 1, ...o.tenant };
  state.tenants.push(t); LH.migrate(state);
  (o.paid || []).forEach(([date, amount], i) => state.payments.push({ id: 'p' + i, tenantId: 'T1', date, amount, status: 'confirmed' }));
  return { state, t };
}

console.log('Who has not paid');
check('nobody late when everyone paid on time', () => {
  const { state } = oneFlat({ paid: [['2026-09-03', 2000], ['2026-10-03', 2000], ['2026-11-03', 2000]] });
  assert.deepStrictEqual(LH.lateTenants(state, d('2026-11-20')), []);
});
check('rent due today is not late yet; the day after it is, by one day', () => {
  const { state } = oneFlat({ paid: [['2026-09-03', 2000], ['2026-10-03', 2000]] });
  assert.strictEqual(LH.lateTenants(state, d('2026-11-05')).length, 0);
  const late = LH.lateTenants(state, d('2026-11-06'));
  assert.deepStrictEqual([late.length, late[0].a.overdue, late[0].a.daysLate], [1, 2000, 1]);
});
check('part paid and past the due day: late, for only what is left', () => {
  const late = LH.lateTenants(oneFlat({ paid: [['2026-09-03', 2000], ['2026-10-03', 2000], ['2026-11-03', 1500]] }).state, d('2026-11-20'));
  assert.deepStrictEqual([late.length, late[0].a.overdue], [1, 500]);
});
check('paid ahead: never late', () => {
  assert.strictEqual(LH.lateTenants(oneFlat({ paid: [['2026-09-03', 20000]] }).state, d('2027-03-01')).length, 0);
});
check('a tenant who moved out owing is still on the list, marked as moved out', () => {
  const { state, t } = oneFlat({ paid: [['2026-09-03', 2000]] });
  LH.endTenancy(state, t, '2026-10-20');
  const late = LH.lateTenants(state, d('2027-01-10'));
  assert.deepStrictEqual([late.length, late[0].past, late[0].a.overdue], [1, true, 2000]);
});
check('a tenant who moved out all paid is not on the list', () => {
  const { state, t } = oneFlat({ paid: [['2026-09-03', 4000]] });
  LH.endTenancy(state, t, '2026-10-20');
  assert.strictEqual(LH.lateTenants(state, d('2027-01-10')).length, 0);
});
check('a payment not confirmed yet does not take anyone off the list', () => {
  const { state } = oneFlat();
  state.payments.push({ id: 'w', tenantId: 'T1', date: '2026-09-04', amount: 2000, status: 'pending' });
  assert.strictEqual(LH.lateTenants(state, d('2026-09-10')).length, 1);
});
check('a corrected payment no longer counts, so the tenant is late again', () => {
  const { state } = oneFlat({ paid: [['2026-09-03', 2000]] });
  assert.strictEqual(LH.lateTenants(state, d('2026-09-20')).length, 0);
  state.payments.push(LH.correctionFor(state.payments[0], 'Wrong tenant', 'Landlord', 1));
  assert.strictEqual(LH.lateTenants(state, d('2026-09-20')).length, 1);
});
check('Late, Part paid, Due and Paid: the words a landlord sees', () => {
  const word = (paid, day) => { const h = oneFlat({ paid }); return LH.rentState(LH.account(h.state, h.t, d(day))); };
  assert.strictEqual(word([['2026-09-03', 2000]], '2026-09-20'), 'paid');
  assert.strictEqual(word([], '2026-09-03'), 'due'); // due on the 5th, nothing paid yet
  assert.strictEqual(word([['2026-09-02', 500]], '2026-09-03'), 'partial'); // part paid, not late yet
  assert.strictEqual(word([['2026-09-02', 500]], '2026-09-06'), 'late'); // part paid and past the due day: late
  assert.strictEqual(word([], '2026-09-06'), 'late');
  assert.strictEqual(word([['2026-09-03', 9000]], '2026-10-20'), 'paid'); // paid ahead
});
check('the longest late comes first', () => {
  const { state } = oneFlat();
  state.units.push({ id: 'U2', propertyId: 'P1', label: 'Flat 2', rent: 1000, service: 0, period: 'month' });
  const t2 = { id: 'T2', name: 'Mwila' }; state.tenants.push(t2);
  LH.startTenancy(state, t2, 'U2', '2026-11-01', { dueDay: 1, every: 1, deposit: 0 });
  assert.deepStrictEqual(LH.lateTenants(state, d('2026-11-20')).map((s) => s.t.id), ['T1', 'T2']);
});

console.log('See graphs of your money');
check('a month: rent due in it, money paid in it, deductions in it', () => {
  const { state } = oneFlat({ paid: [['2026-09-03', 2000], ['2026-10-30', 3000]] });
  state.deductions.push({ id: 'd1', amount: 250, reason: 'Repairs', propertyId: '', date: '2026-10-12' });
  assert.deepStrictEqual(LH.monthStats(state, 2026, 9, d('2026-11-20')), { expected: 2000, received: 3000, deductions: 250 });
  assert.deepStrictEqual(LH.monthStats(state, 2026, 10, d('2026-11-20')), { expected: 2000, received: 0, deductions: 0 });
  assert.deepStrictEqual(LH.monthStats(state, 2026, 11, d('2026-11-20')), { expected: 0, received: 0, deductions: 0 });
});
check('a correction takes the money back off the month it was paid in', () => {
  const { state } = oneFlat({ paid: [['2026-09-03', 2000]] });
  state.payments.push(LH.correctionFor(state.payments[0], 'Wrong amount', 'Landlord', 1));
  assert.strictEqual(LH.monthStats(state, 2026, 8, d('2026-11-20')).received, 0);
});
check('money from a past home counts under the property it was paid at', () => {
  const { state, t } = oneFlat({ paid: [['2026-09-03', 2000]] });
  state.units.push({ id: 'U2', propertyId: 'P2', label: 'Shop 1', rent: 3000, service: 0, period: 'month' });
  state.payments[0].tenancyId = LH.currentTenancy(state, t).id;
  Object.assign(LH.currentTenancy(state, t), { moveOut: '2026-09-20', chargeTo: '2026-09-30' });
  LH.startTenancy(state, t, 'U2', '2026-10-01', { dueDay: 5, every: 1, deposit: 0 });
  const today = d('2026-11-20');
  assert.deepStrictEqual([LH.monthStats(state, 2026, 8, today, 'P1').received, LH.monthStats(state, 2026, 8, today, 'P2').received], [2000, 0]);
  assert.deepStrictEqual([LH.monthStats(state, 2026, 10, today, 'P1').expected, LH.monthStats(state, 2026, 10, today, 'P2').expected], [0, 3000]);
});
check('ngwee add up to the exact ngwee', () => {
  const { state } = oneFlat({ unit: { rent: 0.1 }, paid: [['2026-09-03', 0.1], ['2026-09-04', 0.2]] });
  assert.strictEqual(LH.monthStats(state, 2026, 8, d('2026-09-20')).received, 0.3);
});
check('the years go back to the first rent due, even before any payment', () => {
  const { state } = oneFlat({ tenant: { since: '2024-03-01' } });
  assert.deepStrictEqual(LH.moneyYears(state, d('2026-12-20')), [2026, 2025, 2024]);
  assert.deepStrictEqual(LH.moneyYears({ tenants: [], payments: [] }, d('2026-12-20')), [2026]);
});

console.log('Against the second calculation, on 3,000 made-up landlords');
check('every tenant: what they owe, what is late and for how many days', () => {
  let tenants = 0, late = 0;
  for (let n = 0; n < 3000; n++) {
    const today = d(addDays('2025-01-01', int(0, 900))), state = landlord(today);
    state.tenants.forEach((t) => {
      const a = LH.account(state, t, today), c = owed(state, t, today), tag = `landlord ${n}, ${t.id}, ${iso(today)}`;
      near(a.balance, c.balance, `balance (${tag})`);
      near(a.overdue, c.late, `late (${tag})`);
      if (c.late > 0.005) { assert.strictEqual(a.daysLate, c.daysLate, `days late (${tag})`); late++; }
      // The status the screens show agrees with the late amount.
      assert.strictEqual(a.status === 'overdue' || (a.status === 'partial' && a.daysLate > 0), a.overdue > 0, `status (${tag})`);
      // Late / Part paid / Due / Paid, as every screen shows it, agrees with the second calculation.
      const word = LH.rentState(a);
      const want = c.late > 0.005 ? 'late' : c.balance > 0.005 ? (paidOnOldest(state, t, today) ? 'partial' : 'due') : 'paid';
      assert.strictEqual(word, want, `Late / Part paid / Due / Paid (${tag})`);
      tenants++;
    });
    const list = LH.lateTenants(state, today);
    assert.deepStrictEqual(list.map((s) => s.t.id).sort(), state.tenants.filter((t) => owed(state, t, today).late > 0.005).map((t) => t.id).sort(), `who is late (landlord ${n})`);
    list.forEach((s, i) => { if (i) assert.ok(list[i - 1].a.daysLate >= s.a.daysLate, 'longest late first'); });
  }
  assert.ok(tenants > 5000 && late > 1000, `enough cases: ${tenants} tenants, ${late} late`);
});
check('every month of every year: expected, received and deductions', () => {
  let months = 0;
  for (let n = 0; n < 1500; n++) {
    const today = d(addDays('2025-01-01', int(0, 900))), state = landlord(today);
    const years = LH.moneyYears(state, today);
    for (const y of years) for (let m = 0; m < 12; m++) {
      const a = LH.monthStats(state, y, m, today), c = monthCheck(state, y, m, today), tag = `landlord ${n}, ${y}-${m + 1}`;
      near(a.expected, c.expected, `expected (${tag})`); near(a.received, c.received, `received (${tag})`); near(a.deductions, c.deductions, `deductions (${tag})`);
      months++;
    }
    // Nothing falls outside the years shown.
    const shown = (s) => years.includes(Number(s.slice(0, 4)));
    assert.ok(state.payments.every((p) => shown(p.date)) && state.deductions.every((x) => shown(x.date)), 'every payment and deduction is in a year shown');
    state.tenants.forEach((t) => chargesOf(state, t, today).forEach((c) => assert.ok(years.includes(c.due.getFullYear()), 'every rent due is in a year shown')));
    // The properties add up to the whole.
    const m = today.getMonth(), all = LH.monthStats(state, today.getFullYear(), m, today);
    const parts = ['P1', 'P2'].map((p) => LH.monthStats(state, today.getFullYear(), m, today, p));
    near(parts[0].expected + parts[1].expected, all.expected, `properties add up, expected (landlord ${n})`);
    near(parts[0].received + parts[1].received, all.received, `properties add up, received (landlord ${n})`);
  }
  assert.ok(months > 30000, `enough months: ${months}`);
});
check('the demo landlord: every figure agrees', () => {
  const today = d('2026-12-17'), state = LH.seed(today);
  state.tenants.forEach((t) => { const a = LH.account(state, t, today), c = owed(state, t, today); near(a.balance, c.balance, t.name); near(a.overdue, c.late, t.name); });
  for (let m = 0; m < 12; m++) { const a = LH.monthStats(state, 2026, m, today), c = monthCheck(state, 2026, m, today); near(a.expected, c.expected, 'expected ' + m); near(a.received, c.received, 'received ' + m); }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
