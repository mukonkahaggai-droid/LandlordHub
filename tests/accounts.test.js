/* Tests for rent calculations (LH.account in core.js) and for checking records that arrive from outside (sync.js).
   Run: node tests/accounts.test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
global.window = {};
const run = (f) => new Function(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))();
run('core.js');
const LH = global.window.LH;

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}
const d = (s) => LH.parse(s), iso = LH.iso;
// One tenant in one flat at K2,000 a month, due on the 5th, since 1 September 2026.
function home(o = {}) {
  const state = { units: [{ id: 'U1', propertyId: 'P1', label: 'Flat 1', rent: 2000, service: 0, period: 'month', ...o.unit }], payments: [], tenants: [], tenancies: [] };
  const t = { id: 'T1', name: 'Chanda', unitId: 'U1', since: '2026-09-01', dueDay: 5, every: 1, ...o.tenant };
  state.tenants.push(t); LH.migrate(state);
  (o.paid || []).forEach(([date, amount], i) => state.payments.push({ id: 'p' + i, tenantId: 'T1', date, amount, status: 'confirmed' }));
  return { state, t, at: (day) => LH.account(state, t, d(day)) };
}

console.log('What is owed');
check('nothing paid for three months', () => {
  const a = home().at('2026-11-20');
  assert.deepStrictEqual([a.balance, a.overdue, a.nextAmount, iso(a.dueDate), a.status], [6000, 6000, 6000, '2026-09-05', 'overdue']);
});
check('part paid: only what is left is asked for, not the full rent', () => {
  const a = home({ paid: [['2026-09-03', 2000], ['2026-10-03', 2000], ['2026-11-03', 1500]] }).at('2026-11-20');
  assert.deepStrictEqual([a.balance, a.overdue, a.nextAmount, a.status], [500, 500, 500, 'partial']);
});
check('rent charged but not yet due is owed, not late', () => {
  const a = home({ paid: [['2026-09-03', 2000], ['2026-10-03', 2000]] }).at('2026-11-02');
  assert.deepStrictEqual([a.balance, a.overdue, a.nextAmount, iso(a.dueDate), a.daysLate], [2000, 0, 2000, '2026-11-05', 0]);
});
check('one month late and the next not due yet: only the late part counts as late', () => {
  const a = home({ paid: [['2026-09-03', 2000]] }).at('2026-11-02');
  assert.deepStrictEqual([a.balance, a.overdue, a.daysLate], [4000, 2000, 28]);
});
check('ngwee add up exactly', () => {
  const a = home({ unit: { rent: 1000.1 }, paid: [['2026-09-03', 1000.1], ['2026-10-03', 0.2]] }).at('2026-10-20');
  assert.strictEqual(a.balance, 999.9);
  assert.strictEqual(a.nextAmount, 999.9);
});

check('every payment comes off the rent, one after another, down to nothing', () => {
  const h = home({ tenant: { since: '2026-11-01' } }), left = [];
  [0, 500, 250.5, 1249.5, 300].forEach((amount, i) => {
    if (amount) h.state.payments.push({ id: 'x' + i, tenantId: 'T1', date: '2026-11-1' + i, amount, status: 'confirmed' });
    left.push(h.at('2026-11-20').balance);
  });
  assert.deepStrictEqual(left, [2000, 1500, 1249.5, 0, -300]);
});
check('a payment not confirmed yet, or rejected, does not come off the rent', () => {
  const h = home({ tenant: { since: '2026-11-01' } });
  ['pending', 'rejected'].forEach((status, i) => h.state.payments.push({ id: 'y' + i, tenantId: 'T1', date: '2026-11-10', amount: 500, status }));
  assert.strictEqual(h.at('2026-11-20').balance, 2000);
});

console.log('Paid up and paid ahead');
check('paid up: the next rent is the full amount on the next due day', () => {
  const a = home({ paid: [['2026-09-03', 6000]] }).at('2026-11-20');
  assert.deepStrictEqual([a.balance, a.status, iso(a.dueDate), a.nextAmount, a.aheadUntil], [0, 'paid', '2026-12-05', 2000, null]);
});
check('a small credit comes off the next rent', () => {
  const a = home({ paid: [['2026-09-03', 6500]] }).at('2026-11-20');
  assert.deepStrictEqual([iso(a.dueDate), a.nextAmount, a.aheadUntil], ['2026-12-05', 1500, null]);
});
check('three months ahead, over the new year', () => {
  const a = home({ paid: [['2026-09-03', 12000]] }).at('2026-11-20');
  assert.deepStrictEqual([iso(a.dueDate), a.nextAmount, a.aheadUntil], ['2027-03-05', 2000, 'Feb 2027']);
});
check('a booked rent rise counts when rent was paid ahead', () => {
  const h = home({ paid: [['2026-09-03', 10000]] });
  LH.setRate(h.state.units[0], '2026-12-01', 3000, 0);
  const a = h.at('2026-11-20'); // K4,000 ahead: all of December and K1,000 of January
  assert.deepStrictEqual([iso(a.dueDate), a.nextAmount, a.aheadUntil], ['2027-01-05', 2000, 'Dec 2026']);
});
check('paid every 3 months', () => {
  const a = home({ tenant: { every: 3 }, paid: [['2026-09-03', 6000]] }).at('2026-10-20');
  assert.deepStrictEqual([a.balance, iso(a.dueDate), a.nextAmount], [0, '2026-12-05', 6000]);
});
check('a free home never breaks the figures', () => {
  const a = home({ unit: { rent: 0 } }).at('2026-11-20');
  assert.strictEqual(a.balance, 0);
  assert.ok(!isNaN(a.dueDate) && !isNaN(a.nextAmount));
});
check('moved in after the due day: not late on the first day', () => {
  const a = home({ tenant: { since: '2026-11-20', dueDay: 1 } }).at('2026-11-20');
  assert.deepStrictEqual([a.daysLate, a.overdue, iso(a.dueDate), a.balance], [0, 0, '2026-11-20', 2000]);
});
check('due on the 31st falls on the last day of short months', () => {
  const a = home({ tenant: { since: '2027-02-01', dueDay: 31 } }).at('2027-02-10');
  assert.strictEqual(iso(a.dueDate), '2027-02-28');
});
check('a tenant who left is not asked for future rent', () => {
  const h = home({ paid: [['2026-09-03', 6000]] });
  LH.endTenancy(h.state, h.t, '2026-11-15');
  const a = h.at('2027-03-01');
  assert.deepStrictEqual([a.balance, a.overdue], [0, 0]);
});
check('records of an earlier home still add up: each home is charged at its own rent', () => {
  const h = home({ paid: [['2026-09-03', 4000]] });
  h.state.units.push({ id: 'U2', propertyId: 'P2', label: 'Flat 2', rent: 3000, service: 0, period: 'month' });
  Object.assign(LH.currentTenancy(h.state, h.t), { moveOut: '2026-10-20', chargeTo: '2026-10-31' });
  LH.startTenancy(h.state, h.t, 'U2', '2026-10-20', { dueDay: 5, every: 1, deposit: 0, chargeFrom: '2026-11-01' });
  assert.deepStrictEqual([h.at('2026-11-20').charged, h.at('2026-11-20').balance], [7000, 3000]);
});

console.log('Reading amounts and dates');
check('the word "Bank" before a number is not kwacha', () => {
  const m = LH.parseMoneySms('You have received ZMW 1,100.00 from BWALYA MWANSA 0954410987 at Bank 5000. Transaction ID: 7845123690');
  assert.strictEqual(m[0].amount, 1100);
});
check('an amount written before ZMW', () => {
  const m = LH.parseMoneySms('You have received 1,100.50 ZMW from BWALYA MWANSA 0954410987. Transaction ID: 7845123690');
  assert.strictEqual(m[0].amount, 1100.5);
});
check('ids are long, random and plain', () => {
  const ids = Array.from({ length: 500 }, () => LH.uid('p'));
  assert.strictEqual(new Set(ids).size, 500);
  assert.ok(ids.every((x) => /^p[a-z0-9]{14}$/.test(x)));
});

console.log('Records that arrive from outside');
const syncSrc = fs.readFileSync(path.join(__dirname, '..', 'sync.js'), 'utf8');
const tidy = new Function(`${syncSrc.slice(syncSrc.indexOf("  var ID = /^"), syncSrc.indexOf('  // Fields the rules and other devices rely on:'))}; return tidy;`)();
const pay = { tenantId: 'T1', amount: 500, date: '2026-11-20', status: 'pending', at: 1 };
check('a good record passes unchanged', () => assert.deepStrictEqual(tidy('payments', 'p1', { ...pay, id: 'p1' }), { ...pay, id: 'p1' }));
check('an id carrying web code is left out', () => assert.strictEqual(tidy('payments', 'x"><img src=x onerror=alert(1)>', pay), null));
check('the record takes its real id, not one written inside it', () => assert.strictEqual(tidy('payments', 'p1', { ...pay, id: '"><script>' }).id, 'p1'));
check('a payment with no real amount is left out', () => [0, -5, NaN, Infinity, '500', null, {}].forEach((amount) => assert.strictEqual(tidy('payments', 'p1', { ...pay, amount }), null)));
check('bad dates, times and types are put right instead of breaking the app', () => {
  const x = tidy('payments', 'p1', { ...pay, date: 'soon', at: 'x', ref: { a: 1 }, note: 5, status: 'paid!' });
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(x.date) && !('at' in x));
  assert.deepStrictEqual([x.ref, x.note, x.status], ['', '5', 'pending']);
  assert.strictEqual(tidy('requests', 'r1', { status: 'zzz' }).status, 'open');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
