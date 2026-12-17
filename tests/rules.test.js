// Tests for firestore.rules, run against Firebase's emulator on this laptop (never the real database).
//   npm run test:rules
// Each test signs in as someone (a landlord, a tenant, a caretaker, a stranger) and checks what
// they can and can't read or write.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');

const LANDLORD = 'landlordA', OTHER_LANDLORD = 'landlordB';
const PH = {
  landlord: '+260966123456', otherLandlord: '+260955000111',
  tenant1: '+260965123344', tenant2: '+260971882301', caretaker: '+260977345120', stranger: '+260961111111',
};

let env;
const L = `landlords/${LANDLORD}`;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-landlord-hub',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8085 },
  });
});
after(async () => { await env.cleanup(); });

// Fresh sample data before every test, written with the rules switched off.
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const set = (p, d) => db.doc(p).set(d);
    await set(L, { name: 'Haggai Mukonka', phone: PH.landlord, business: 'Mukonka Properties' });
    await set(`landlords/${OTHER_LANDLORD}`, { name: 'Other Landlord', phone: PH.otherLandlord });
    await set(`landlords/${OTHER_LANDLORD}/tenants/X1`, { name: 'Someone else', propertyId: 'Q1' });

    await set(`${L}/properties/P1`, { name: 'Kabulonga Flats' });
    await set(`${L}/properties/P3`, { name: 'Parklands House' });
    await set(`${L}/units/U1`, { propertyId: 'P1', label: 'Flat 1', rent: 5500 });
    await set(`${L}/units/U2`, { propertyId: 'P1', label: 'Flat 2', rent: 5500 });
    await set(`${L}/units/U13`, { propertyId: 'P3', label: 'Main house', rent: 7500 });
    await set(`${L}/tenants/T1`, { name: 'Chanda Mulenga', phone: PH.tenant1, unitId: 'U1', propertyId: 'P1' });
    await set(`${L}/tenants/T2`, { name: 'Natasha Phiri', phone: PH.tenant2, unitId: 'U2', propertyId: 'P1' });
    await set(`${L}/tenants/T11`, { name: 'Kelvin Chileshe', unitId: 'U13', propertyId: 'P3' });
    await set(`${L}/caretakers/C1`, { name: 'Esther Mumba', phone: PH.caretaker, propertyIds: ['P1'] });

    await set(`${L}/members/${PH.tenant1}`, { phone: PH.tenant1, role: 'tenant', refId: 'T1', propertyId: 'P1', unitId: 'U1' });
    await set(`${L}/members/${PH.tenant2}`, { phone: PH.tenant2, role: 'tenant', refId: 'T2', propertyId: 'P1', unitId: 'U2' });
    await set(`${L}/members/${PH.caretaker}`, { phone: PH.caretaker, role: 'caretaker', refId: 'C1', propertyIds: ['P1'] });

    await set(`${L}/payments/pay1`, { tenantId: 'T1', propertyId: 'P1', amount: 5500, status: 'confirmed', by: 'landlord', receipt: 'LH-2026-0001' });
    await set(`${L}/payments/pay2`, { tenantId: 'T2', propertyId: 'P1', amount: 3000, status: 'confirmed', by: 'landlord', receipt: 'LH-2026-0002' });
    await set(`${L}/payments/pay11`, { tenantId: 'T11', propertyId: 'P3', amount: 7500, status: 'confirmed', by: 'landlord', receipt: 'LH-2026-0003' });
    await set(`${L}/notices/N1`, { title: 'Water off Saturday', audience: 'P1' });
    await set(`${L}/notices/N2`, { title: 'Exams quiet hours', audience: 'P2' });
    await set(`${L}/notices/N3`, { title: 'Office closed Friday', audience: 'all' });
    await set(`${L}/requests/R1`, { tenantId: 'T2', propertyId: 'P1', text: 'Tap leaking', status: 'open' });
    await set(`${L}/requests/R11`, { tenantId: 'T11', propertyId: 'P3', text: 'Gate light', status: 'open' });
    await set(`${L}/notices/N4`, { title: 'Late rent letter', audience: 'T1' });
    await set(`${L}/notices/N5`, { title: 'Rent change', audience: ['T2', 'T11'] });
    await set(`${L}/messages/M1`, { tenantId: 'T1', propertyId: 'P1', from: 'tenant', about: 'rent', promise: '2026-11-27', text: "I'll pay on Friday", read: false });
    await set(`${L}/messages/M2`, { tenantId: 'T2', propertyId: 'P1', from: 'tenant', about: 'N1', text: 'Thanks', read: false });
    await set(`${L}/messages/M3`, { tenantId: 'T1', propertyId: 'P1', from: 'landlord', about: null, text: 'Thank you, Chanda', read: false });
    await set(`${L}/activity/A1`, { text: 'Sent a notice', byPhone: PH.landlord });
    await set(`${L}/deductions/D1`, { amount: 400, reason: 'Repairs' });
    await set(`${L}/private/settings`, { reminders: { weekly: true } });
    await set(`${L}/counters/receipts`, { next: 4 });
  });
});

const as = {
  landlord: () => env.authenticatedContext(LANDLORD, { phone_number: PH.landlord }).firestore(),
  otherLandlord: () => env.authenticatedContext(OTHER_LANDLORD, { phone_number: PH.otherLandlord }).firestore(),
  tenant1: () => env.authenticatedContext('uidT1', { phone_number: PH.tenant1 }).firestore(),
  caretaker: () => env.authenticatedContext('uidC1', { phone_number: PH.caretaker }).firestore(),
  stranger: () => env.authenticatedContext('uidX', { phone_number: PH.stranger }).firestore(),
  nobody: () => env.unauthenticatedContext().firestore(),
};

/* ---------- Landlord ---------- */
test('landlord can read and change everything of their own', async () => {
  const db = as.landlord();
  await assertSucceeds(db.doc(L).get());
  await assertSucceeds(db.collection(`${L}/tenants`).get());
  await assertSucceeds(db.collection(`${L}/payments`).get());
  await assertSucceeds(db.doc(`${L}/tenants/T1`).update({ dueDay: 5 }));
  await assertSucceeds(db.doc(`${L}/private/settings`).get());
  await assertSucceeds(db.doc(`${L}/deductions/D1`).delete());
});

test('landlord profile must use their own phone and never hold NRC or TPIN', async () => {
  const db = as.landlord();
  await assertSucceeds(db.doc(L).set({ name: 'Haggai', phone: PH.landlord }));
  await assertFails(db.doc(L).set({ name: 'Haggai', phone: PH.landlord, nrc: '204518/10/1' }));
  await assertFails(db.doc(L).set({ name: 'Haggai', phone: PH.landlord, tpin: '1001234567' }));
  await assertFails(db.doc(L).set({ name: 'Haggai', phone: PH.landlord, passport: 'ZN123456' }));
  await assertFails(db.doc(L).set({ name: 'Haggai', phone: '+260970000000' }));
  await assertFails(db.doc(`${L}/tenants/T1`).update({ nrc: '1234/56/7' }));
});

test("a landlord can't see or touch another landlord's records", async () => {
  const db = as.otherLandlord();
  await assertFails(db.doc(L).get());
  await assertFails(db.doc(`${L}/tenants/T1`).get());
  await assertFails(db.collection(`${L}/payments`).get());
  await assertFails(db.doc(`${L}/tenants/T1`).update({ name: 'Hacked' }));
  await assertFails(db.doc(`landlords/${LANDLORD}`).set({ name: 'Take over', phone: PH.otherLandlord }));
});

/* ---------- Not signed in, or signed in but nobody's tenant ---------- */
test('someone not signed in can read and write nothing', async () => {
  const db = as.nobody();
  await assertFails(db.doc(L).get());
  await assertFails(db.doc(`${L}/tenants/T1`).get());
  await assertFails(db.doc(`${L}/payments/new`).set({ tenantId: 'T1', propertyId: 'P1', amount: 10, status: 'pending', by: 'tenant' }));
});

test("a signed-in stranger can't see a landlord's records", async () => {
  const db = as.stranger();
  await assertFails(db.doc(L).get());
  await assertFails(db.doc(`${L}/tenants/T1`).get());
  await assertFails(db.collection(`${L}/notices`).where('audience', '==', 'all').get());
  // …and can't make themselves a tenant.
  await assertFails(db.doc(`${L}/members/${PH.stranger}`).set({ phone: PH.stranger, role: 'tenant', refId: 'T1', propertyId: 'P1', unitId: 'U1' }));
});

/* ---------- Tenant ---------- */
test('a tenant finds their landlord by their own phone number', async () => {
  const db = as.tenant1();
  const snap = await assertSucceeds(db.collectionGroup('members').where('phone', '==', PH.tenant1).get());
  if (snap.size !== 1) throw new Error('expected one membership, got ' + snap.size);
  await assertFails(db.collectionGroup('members').where('phone', '==', PH.tenant2).get());
  await assertSucceeds(db.doc(L).get()); // landlord's name and phone
});

test('a tenant sees only their own tenancy, home and payments', async () => {
  const db = as.tenant1();
  await assertSucceeds(db.doc(`${L}/tenants/T1`).get());
  await assertFails(db.doc(`${L}/tenants/T2`).get());
  await assertSucceeds(db.doc(`${L}/units/U1`).get());
  await assertFails(db.doc(`${L}/units/U2`).get());
  await assertSucceeds(db.doc(`${L}/properties/P1`).get());
  await assertFails(db.doc(`${L}/properties/P3`).get());
  await assertSucceeds(db.collection(`${L}/payments`).where('tenantId', '==', 'T1').get());
  await assertFails(db.collection(`${L}/payments`).get());
  await assertFails(db.doc(`${L}/payments/pay2`).get());
  await assertFails(db.collection(`${L}/caretakers`).get());
  await assertFails(db.doc(`${L}/private/settings`).get());
  await assertFails(db.collection(`${L}/deductions`).get());
  await assertFails(db.collection(`${L}/activity`).get());
});

test('a tenant sees notices for their property and for everyone, not other properties', async () => {
  const db = as.tenant1();
  await assertSucceeds(db.collection(`${L}/notices`).where('audience', 'in', ['all', 'P1']).get());
  await assertSucceeds(db.doc(`${L}/notices/N1`).get());
  await assertSucceeds(db.doc(`${L}/notices/N3`).get());
  await assertFails(db.doc(`${L}/notices/N2`).get());
});

test('a tenant can report their own payment as waiting for confirmation, nothing more', async () => {
  const db = as.tenant1();
  const ok = { tenantId: 'T1', propertyId: 'P1', amount: 2000, status: 'pending', by: 'tenant', method: 'Zamtel Kwacha', date: '2026-11-23' };
  await assertSucceeds(db.collection(`${L}/payments`).add(ok));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, status: 'confirmed' }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, tenantId: 'T2' }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, receipt: 'LH-2026-9999' }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, amount: -500 }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, amount: '2000' }));
  await assertFails(db.doc(`${L}/payments/pay1`).update({ amount: 99999 }));
  await assertFails(db.doc(`${L}/payments/pay1`).delete());
});

test('a tenant can report a repair for their own home but not change repairs', async () => {
  const db = as.tenant1();
  const ok = { tenantId: 'T1', propertyId: 'P1', text: 'Door lock broken', status: 'open', date: '2026-11-23' };
  await assertSucceeds(db.collection(`${L}/requests`).add(ok));
  await assertFails(db.collection(`${L}/requests`).add({ ...ok, tenantId: 'T2' }));
  await assertFails(db.collection(`${L}/requests`).add({ ...ok, status: 'done' }));
  await assertFails(db.doc(`${L}/requests/R1`).get()); // T2's request
  await assertFails(db.doc(`${L}/requests/R1`).update({ status: 'done' }));
});

test("a tenant can't change their own tenancy or membership", async () => {
  const db = as.tenant1();
  await assertFails(db.doc(`${L}/tenants/T1`).update({ deposit: 0 }));
  await assertFails(db.doc(`${L}/members/${PH.tenant1}`).update({ refId: 'T2' }));
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 5 }));
});

test('a tenant can add to the activity log under their own number only', async () => {
  const db = as.tenant1();
  await assertSucceeds(db.collection(`${L}/activity`).add({ text: 'Reported a payment', byPhone: PH.tenant1, date: '2026-11-23' }));
  await assertFails(db.collection(`${L}/activity`).add({ text: 'Pretending', byPhone: PH.landlord, date: '2026-11-23' }));
});

/* ---------- Caretaker ---------- */
test('a caretaker sees only their assigned properties', async () => {
  const db = as.caretaker();
  await assertSucceeds(db.doc(`${L}/properties/P1`).get());
  await assertFails(db.doc(`${L}/properties/P3`).get());
  await assertSucceeds(db.doc(`${L}/tenants/T1`).get());
  await assertFails(db.doc(`${L}/tenants/T11`).get());
  await assertSucceeds(db.collection(`${L}/tenants`).where('propertyId', '==', 'P1').get());
  await assertFails(db.collection(`${L}/tenants`).get());
  await assertSucceeds(db.collection(`${L}/payments`).where('propertyId', '==', 'P1').get());
  await assertFails(db.doc(`${L}/payments/pay11`).get());
  await assertSucceeds(db.doc(`${L}/notices/N1`).get());
  await assertSucceeds(db.doc(`${L}/notices/N3`).get());
  await assertFails(db.doc(`${L}/notices/N2`).get());
  await assertFails(db.doc(`${L}/private/settings`).get());
  await assertFails(db.collection(`${L}/deductions`).get());
  await assertFails(db.collection(`${L}/activity`).get());
});

test('a caretaker can record cash only, for tenants in their properties', async () => {
  const db = as.caretaker();
  const ok = { date: '2026-11-23', tenantId: 'T1', propertyId: 'P1', amount: 500, status: 'confirmed', by: 'caretaker', method: 'Cash', receipt: 'LH-2026-0004' };
  await assertSucceeds(db.collection(`${L}/payments`).add(ok));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, method: 'MTN MoMo' }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, tenantId: 'T11', propertyId: 'P3' }));
  await assertFails(db.collection(`${L}/payments`).add({ ...ok, tenantId: 'T11' })); // T11 isn't in P1
  await assertFails(db.doc(`${L}/payments/pay1`).update({ amount: 1 }));
  await assertFails(db.doc(`${L}/payments/pay1`).delete());
});

test('a caretaker can move a repair along but not rewrite it', async () => {
  const db = as.caretaker();
  await assertSucceeds(db.doc(`${L}/requests/R1`).update({ status: 'progress', updatedBy: 'Esther Mumba' }));
  await assertFails(db.doc(`${L}/requests/R1`).update({ text: 'Nothing wrong' }));
  await assertFails(db.doc(`${L}/requests/R1`).update({ status: 'deleted' }));
  await assertFails(db.doc(`${L}/requests/R11`).update({ status: 'done' })); // not their property
});

test('receipt numbers only ever go up by one', async () => {
  const db = as.caretaker();
  await assertSucceeds(db.doc(`${L}/counters/receipts`).update({ next: 5 }));
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 4 }));
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 50 }));
  await assertFails(as.tenant1().doc(`${L}/counters/receipts`).get());
});

test("a caretaker can't add members or change tenants", async () => {
  const db = as.caretaker();
  await assertFails(db.doc(`${L}/members/${PH.stranger}`).set({ phone: PH.stranger, role: 'tenant', refId: 'T1', propertyId: 'P1', unitId: 'U1' }));
  await assertFails(db.doc(`${L}/tenants/T1`).update({ name: 'Changed' }));
  await assertFails(db.doc(`${L}/caretakers/C1`).update({ propertyIds: ['P1', 'P3'] }));
});

/* ---------- Messages ---------- */
test('a tenant sees notices sent to them personally, not to other tenants', async () => {
  const db = as.tenant1();
  await assertSucceeds(db.doc(`${L}/notices/N4`).get());
  await assertFails(db.doc(`${L}/notices/N5`).get());
});

test('a tenant can message their landlord and read only their own conversation', async () => {
  const db = as.tenant1();
  const ok = { tenantId: 'T1', propertyId: 'P1', from: 'tenant', about: 'rent', promise: '2026-11-27', text: "I'll pay K2,000 on Friday.", read: false, date: '2026-11-23' };
  await assertSucceeds(db.collection(`${L}/messages`).add(ok));
  await assertFails(db.collection(`${L}/messages`).add({ ...ok, tenantId: 'T2' }));
  await assertFails(db.collection(`${L}/messages`).add({ ...ok, from: 'landlord' }));
  await assertFails(db.collection(`${L}/messages`).add({ ...ok, text: '' }));
  await assertFails(db.collection(`${L}/messages`).add({ ...ok, text: 'x'.repeat(501) }));
  await assertSucceeds(db.collection(`${L}/messages`).where('tenantId', '==', 'T1').get());
  await assertFails(db.doc(`${L}/messages/M2`).get());
  await assertFails(db.collection(`${L}/messages`).get());
});

test("nobody can change what was said; each side can only mark the other's message as read", async () => {
  await assertSucceeds(as.tenant1().doc(`${L}/messages/M3`).update({ read: true }));
  await assertFails(as.tenant1().doc(`${L}/messages/M3`).update({ text: 'Changed' }));
  await assertFails(as.tenant1().doc(`${L}/messages/M1`).update({ promise: '2026-12-31' }));
  await assertFails(as.tenant1().doc(`${L}/messages/M1`).delete());
  await assertSucceeds(as.landlord().doc(`${L}/messages/M1`).update({ read: true }));
  await assertFails(as.landlord().doc(`${L}/messages/M1`).update({ text: 'Changed' }));
});

test("a landlord can read and answer every tenant; caretakers and strangers can't see messages", async () => {
  const db = as.landlord();
  await assertSucceeds(db.collection(`${L}/messages`).get());
  await assertSucceeds(db.collection(`${L}/messages`).add({ tenantId: 'T2', propertyId: 'P1', from: 'landlord', about: 'N1', text: 'Yes, by 15:00.', read: false }));
  await assertFails(db.collection(`${L}/messages`).add({ tenantId: 'T2', propertyId: 'P1', from: 'tenant', text: 'Pretending to be Natasha', read: false }));
  await assertFails(as.caretaker().collection(`${L}/messages`).where('propertyId', '==', 'P1').get());
  await assertFails(as.stranger().doc(`${L}/messages/M1`).get());
  await assertFails(as.otherLandlord().collection(`${L}/messages`).get());
});

/* ---------- Phase 4: the exact reads a tenant's and caretaker's phone make (sync.js memberSources) ---------- */
test("a tenant's phone can read every part of its share the way sync.js asks for it", async () => {
  const db = as.tenant1(), b = db.doc(L);
  await assertSucceeds(b.get());
  await assertSucceeds(b.collection('tenants').doc('T1').get());
  await assertSucceeds(b.collection('units').doc('U1').get());
  await assertSucceeds(b.collection('properties').doc('P1').get());
  for (const c of ['payments', 'requests', 'messages']) await assertSucceeds(b.collection(c).where('tenantId', '==', 'T1').get());
  for (const a of ['all', 'P1', 'T1']) await assertSucceeds(b.collection('notices').where('audience', '==', a).get());
  await assertSucceeds(b.collection('notices').where('audience', 'array-contains', 'T1').get());
});

test("a caretaker's phone can read every part of its share the way sync.js asks for it", async () => {
  const db = as.caretaker(), b = db.doc(L);
  await assertSucceeds(b.get());
  await assertSucceeds(b.collection('caretakers').doc('C1').get());
  await assertSucceeds(b.collection('notices').where('audience', '==', 'all').get());
  await assertSucceeds(b.collection('properties').doc('P1').get());
  for (const c of ['units', 'tenants', 'payments', 'requests']) await assertSucceeds(b.collection(c).where('propertyId', '==', 'P1').get());
  await assertSucceeds(b.collection('notices').where('audience', '==', 'P1').get());
  // …and nothing for a property they don't look after.
  for (const c of ['units', 'tenants', 'payments', 'requests']) await assertFails(b.collection(c).where('propertyId', '==', 'P3').get());
});

test('what a tenant and a caretaker send from their own phones is accepted', async () => {
  const t = as.tenant1().doc(L), c = as.caretaker().doc(L);
  // Tenant: reports a payment, a repair, a message; marks the landlord's message read; logs it.
  await assertSucceeds(t.collection('payments').doc('tp1').set({ id: 'tp1', tenantId: 'T1', propertyId: 'P1', amount: 2500, date: '2026-11-23', method: 'Airtel Money', ref: 'CI123', by: 'tenant', byName: 'Chanda Mulenga', status: 'pending', proof: '', note: '', at: 1, _o: 1 }));
  await assertSucceeds(t.collection('requests').doc('tr1').set({ id: 'tr1', tenantId: 'T1', propertyId: 'P1', category: 'Plumbing', text: 'Leak', status: 'open', date: '2026-11-23', _o: 1 }));
  await assertSucceeds(t.collection('messages').doc('tm1').set({ id: 'tm1', tenantId: 'T1', propertyId: 'P1', from: 'tenant', about: 'rent', promise: '2026-11-27', text: "I'll pay Friday", date: '2026-11-23', at: 1, read: false, _o: 1 }));
  await assertSucceeds(t.collection('messages').doc('M3').update({ read: true }));
  await assertSucceeds(t.collection('activity').doc('ta1').set({ id: 'ta1', date: '2026-11-23', who: 'Chanda Mulenga', text: 'Reported a payment', byPhone: PH.tenant1, at: 1, _o: 1 }));
  // Caretaker: records cash with their own receipt series; moves a repair along.
  await assertSucceeds(c.collection('payments').doc('cp1').set({ id: 'cp1', tenantId: 'T2', propertyId: 'P1', amount: 500, date: '2026-11-23', method: 'Cash', ref: '', by: 'caretaker', byName: 'Esther Mumba', status: 'confirmed', receipt: 'LH-2026-C1-0001', at: 1, _o: 1 }));
  await assertSucceeds(c.collection('requests').doc('R1').update({ status: 'progress' }));
});

test('ids, dates and times that could break or attack the landlord\'s app are refused', async () => {
  const t = as.tenant1().doc(L), bad = 'x"><img src=x onerror=alert(1)>';
  const pay = { tenantId: 'T1', propertyId: 'P1', amount: 2500, date: '2026-11-23', method: 'Cash', by: 'tenant', status: 'pending' };
  await assertFails(t.collection('payments').doc(bad).set({ ...pay, id: bad }));
  await assertFails(t.collection('payments').doc(bad).set(pay));
  await assertFails(t.collection('payments').doc('a'.repeat(65)).set(pay));
  for (const date of ['soon', '<b>', 5, null, '2026-13-01']) await assertFails(t.collection('payments').doc('b1').set({ ...pay, date }));
  const { date, ...noDate } = pay; await assertFails(t.collection('payments').doc('b1').set(noDate));
  await assertFails(t.collection('payments').doc('b1').set({ ...pay, at: 'now' }));
  await assertFails(t.collection('requests').doc(bad).set({ tenantId: 'T1', propertyId: 'P1', category: 'Other', text: 'x', status: 'open', date: '2026-11-23' }));
  await assertFails(t.collection('messages').doc('b2').set({ tenantId: 'T1', propertyId: 'P1', from: 'tenant', text: 'x', read: false, date: '2026-11-23', promise: '<b>' }));
  await assertFails(t.collection('messages').doc('M3').update({ read: 'x'.repeat(5000) }));
  await assertSucceeds(t.collection('payments').doc('good_Id-1').set({ ...pay, id: 'good_Id-1', at: 1 }));
});

test('the landlord publishes who may sign in; nobody else can', async () => {
  await assertSucceeds(as.landlord().doc(`${L}/members/+260960000472`).set({ phone: '+260960000472', role: 'tenant', refId: 'T2', propertyId: 'P1', unitId: 'U2' }));
  await assertFails(as.landlord().doc(`${L}/members/+260960000472`).set({ phone: '+260999999999', role: 'tenant', refId: 'T2', propertyId: 'P1', unitId: 'U2' }));
  await assertFails(as.landlord().doc(`${L}/members/+260960000473`).set({ phone: '+260960000473', role: 'landlord', refId: 'L1' }));
  await assertSucceeds(as.landlord().doc(`${L}/members/${PH.tenant2}`).delete());
  await assertFails(as.otherLandlord().doc(`${L}/members/+260960000474`).set({ phone: '+260960000474', role: 'tenant', refId: 'T1', propertyId: 'P1', unitId: 'U1' }));
});

test("the landlord's devices reserve receipt numbers in blocks; the counter only goes up", async () => {
  const db = as.landlord();
  await assertSucceeds(db.doc(`${L}/counters/receipts`).update({ next: 24 }));   // a block of 20 (4 → 24)
  await assertSucceeds(db.doc(`${L}/counters/receipts`).update({ next: 124 }));  // up to 100 at once
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 225 }));     // not more than 100
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 100 }));     // never down
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 124 }));     // never the same again
  await assertFails(db.doc(`${L}/counters/receipts`).update({ next: 130, extra: 1 }));
  await assertFails(as.tenant1().doc(`${L}/counters/receipts`).update({ next: 125 }));
  await assertFails(as.otherLandlord().doc(`${L}/counters/receipts`).update({ next: 125 }));
  // Starting the counter the first time.
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(`${L}/counters/receipts`).delete(); });
  await assertFails(db.doc(`${L}/counters/receipts`).set({ next: 0 }));
  await assertSucceeds(db.doc(`${L}/counters/receipts`).set({ next: 130 }));
});

/* ---------- Rooms and tenancies ---------- */
test('tenancies: a tenant sees only their own, a caretaker those at their properties', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc(`${L}/rooms/rm1`).set({ id: 'rm1', propertyId: 'P1', name: 'Flat 1' });
    await db.doc(`${L}/rooms/rm13`).set({ id: 'rm13', propertyId: 'P3', name: 'Main house' });
    await db.doc(`${L}/tenancies/tn1`).set({ id: 'tn1', tenantId: 'T1', propertyId: 'P1', unitId: 'U1', moveIn: '2025-01-01', moveOut: null });
    await db.doc(`${L}/tenancies/tn1old`).set({ id: 'tn1old', tenantId: 'T1', propertyId: 'P3', unitId: 'U13', moveIn: '2024-01-01', moveOut: '2024-12-31' });
    await db.doc(`${L}/tenancies/tn2`).set({ id: 'tn2', tenantId: 'T2', propertyId: 'P1', unitId: 'U2', moveIn: '2025-01-01', moveOut: null });
    await db.doc(`${L}/tenancies/tn11`).set({ id: 'tn11', tenantId: 'T11', propertyId: 'P3', unitId: 'U13', moveIn: '2025-01-01', moveOut: null });
  });
  const t = as.tenant1().doc(L), c = as.caretaker().doc(L);
  // Tenant: all their own tenancies (including the old one elsewhere), nobody else's, no rooms.
  const mine = await assertSucceeds(t.collection('tenancies').where('tenantId', '==', 'T1').get());
  if (mine.size !== 2) throw new Error('expected 2 tenancies, got ' + mine.size);
  await assertFails(t.collection('tenancies').doc('tn2').get());
  await assertFails(t.collection('tenancies').get());
  await assertFails(t.collection('rooms').doc('rm1').get());
  // Caretaker: rooms and tenancies at P1 only.
  await assertSucceeds(c.collection('rooms').where('propertyId', '==', 'P1').get());
  await assertSucceeds(c.collection('tenancies').where('propertyId', '==', 'P1').get());
  await assertFails(c.collection('rooms').where('propertyId', '==', 'P3').get());
  await assertFails(c.collection('tenancies').doc('tn11').get());
  // Only the landlord writes them, never with ID numbers.
  await assertSucceeds(as.landlord().doc(`${L}/tenancies/tn9`).set({ id: 'tn9', tenantId: 'T2', propertyId: 'P1', unitId: 'U2', moveIn: '2026-12-01', moveOut: null }));
  await assertFails(as.landlord().doc(`${L}/tenancies/tn9`).set({ id: 'tn9', tenantId: 'T2', nrc: '123456/78/1' }));
  await assertFails(t.collection('tenancies').doc('tn1').update({ moveOut: '2026-01-01' }));
  await assertFails(c.collection('rooms').doc('rm1').update({ name: 'Renamed' }));
  await assertFails(as.stranger().doc(`${L}/tenancies/tn1`).get());
});

/* ---------- Everything else ---------- */
test('collections that are not in the rules are closed', async () => {
  await assertFails(as.landlord().doc('anything/else').set({ x: 1 }));
  await assertFails(as.landlord().doc('anything/else').get());
});

test("a tenant's or caretaker's phone can't stuff extra or oversized data into the landlord's records", async () => {
  const t = as.tenant1().doc(L), c = as.caretaker().doc(L);
  const big = 'x'.repeat(5000);
  const pay = { id: 'tpX', tenantId: 'T1', propertyId: 'P1', amount: 100, date: '2026-11-23', method: 'Airtel Money', ref: 'CI1', by: 'tenant', byName: 'Chanda', status: 'pending', at: 1, _o: 1 };
  await assertFails(t.collection('payments').doc('tpX').set({ ...pay, smsKey: 'ref:CI1' }));            // a field the app never sends
  await assertFails(t.collection('payments').doc('tpX').set({ ...pay, note: big }));                    // far too long
  await assertFails(t.collection('payments').doc('tpX').set({ ...pay, method: big }));
  await assertFails(t.collection('payments').doc('tpX').set({ ...pay, id: 'pay1' }));                   // claims another record's id
  await assertFails(t.collection('payments').doc('tpX').set({ ...pay, tenancyId: 'someone-elses' }));   // another tenancy
  await assertSucceeds(t.collection('payments').doc('tpX').set(pay));
  const req = { id: 'trX', tenantId: 'T1', propertyId: 'P1', category: 'Plumbing', text: 'Leak', status: 'open', date: '2026-11-23', _o: 1 };
  await assertFails(t.collection('requests').doc('trX').set({ ...req, text: big }));
  await assertFails(t.collection('requests').doc('trX').set({ ...req, updatedBy: 'landlord' }));
  await assertSucceeds(t.collection('requests').doc('trX').set(req));
  const msg = { id: 'tmX', tenantId: 'T1', propertyId: 'P1', from: 'tenant', about: 'rent', promise: null, text: 'Hi', date: '2026-11-23', at: 1, read: false, _o: 1 };
  await assertFails(t.collection('messages').doc('tmX').set({ ...msg, extra: 'x' }));
  await assertFails(t.collection('messages').doc('tmX').set({ ...msg, about: big }));
  await assertSucceeds(t.collection('messages').doc('tmX').set(msg));
  const act = { id: 'taX', date: '2026-11-23', who: 'Chanda', text: 'Reported a payment', byPhone: PH.tenant1, at: 1, _o: 1 };
  await assertFails(t.collection('activity').doc('taX').set({ ...act, text: big }));
  await assertFails(t.collection('activity').doc('taX').set({ ...act, who: 'Landlord Hub', extra: 1 }));
  await assertSucceeds(t.collection('activity').doc('taX').set(act));
  const cash = { id: 'cpX', tenantId: 'T2', propertyId: 'P1', amount: 500, date: '2026-11-23', method: 'Cash', ref: '', by: 'caretaker', byName: 'Esther', status: 'confirmed', receipt: 'LH-2026-C1-0002', at: 1, _o: 1 };
  await assertFails(c.collection('payments').doc('cpX').set({ ...cash, receipt: big }));
  await assertFails(c.collection('payments').doc('cpX').set({ ...cash, fromSms: true }));
  await assertSucceeds(c.collection('payments').doc('cpX').set(cash));
});

test('pay links: whoever has the code can report one waiting payment for that tenant, and nothing more', async () => {
  const CODE = 'AbCdEfGhJkLmNpQrStUvWx', anyone = env.unauthenticatedContext().firestore();
  const own = env.authenticatedContext(LANDLORD, { phone_number: PH.landlord }).firestore();
  const other = env.authenticatedContext(OTHER_LANDLORD, { phone_number: PH.otherLandlord }).firestore();
  const link = { lid: LANDLORD, tenantId: 'T1', tenancyId: 'TN1', propertyId: 'P1', first: 'Chanda', place: 'Flat 1, Kabulonga Flats', to: 'Mukonka Properties', names: ['Haggai Mukonka'], phone: '0966 123 456', owed: 5500, due: '2026-12-20', at: '2026-12-15' };
  // Only the landlord makes links, only for their own records.
  await assertFails(anyone.doc(`paylinks/${CODE}`).set(link));
  await assertFails(other.doc(`paylinks/${CODE}`).set(link));
  await assertSucceeds(own.doc(`paylinks/${CODE}`).set(link));
  await assertFails(other.doc(`paylinks/${CODE}`).set({ ...link, lid: OTHER_LANDLORD }));
  await assertSucceeds(own.doc(`paylinks/${CODE}`).set({ ...link, owed: 3000 }));
  await assertFails(own.doc('paylinks/short').set(link));
  // Anyone with the code reads that link; nobody lists them.
  await assertSucceeds(anyone.doc(`paylinks/${CODE}`).get());
  await assertFails(anyone.collection('paylinks').get());
  await assertFails(anyone.doc(`paylinks/${CODE}`).delete());

  const pay = { id: 'lp1', tenantId: 'T1', tenancyId: 'TN1', propertyId: 'P1', amount: 600, date: '2026-11-17', method: 'MTN MoMo', ref: '11130000001', by: 'link', byName: 'Chanda', status: 'pending', note: '', at: 1, link: CODE, sms: 'You have transferred 600.00 ZMW', sentAt: '2026-11-17 14:11', fromPhone: '', toPhone: '0977123456' };
  const at = (id) => anyone.doc(`${L}/payments/${id}`);
  const bad = (id, o) => assertFails(at(id).set({ ...pay, id, ...o }));
  await bad('b1', { status: 'confirmed' });
  await bad('b2', { receipt: 'LH-2026-0009' });
  await bad('b3', { tenantId: 'T2' });
  await bad('b4', { link: 'ZZZZZZZZZZZZZZZZZZZZZZ' });
  await bad('b5', { amount: -5 });
  await bad('b6', { sms: 'x'.repeat(801) });
  await bad('b7', { by: 'landlord' });
  await bad('b8', { extra: 1 });
  await assertFails(anyone.doc(`landlords/${OTHER_LANDLORD}/payments/lp1`).set(pay));
  await assertSucceeds(at('lp1').set(pay));
  // Once sent it can't be read back, changed or removed from the link; the landlord confirms it.
  await assertFails(at('lp1').get());
  await assertFails(at('lp1').set({ ...pay, amount: 9000 }));
  await assertFails(at('lp1').delete());
  await assertFails(at('pay1').set({ ...pay, id: 'pay1' }));
  await assertSucceeds(own.doc(`${L}/payments/lp1`).update({ status: 'confirmed', receipt: 'LH-2026-0010' }));
});

/* ---------- Records nobody can edit, and documents ---------- */
test('a confirmed payment is locked for everyone; a mistake is fixed with one correcting entry', async () => {
  const db = as.landlord(), p = (id) => db.doc(`${L}/payments/${id}`);
  for (const change of [{ amount: 1 }, { status: 'rejected' }, { tenantId: 'T2' }, { date: '2026-01-01' }, { receipt: 'X' }]) await assertFails(p('pay1').update(change));
  await assertFails(p('pay1').delete());
  await assertSucceeds(p('pay1').update({ seal: 'a'.repeat(64), _o: 3 }));
  await assertFails(p('pay1').update({ seal: 'b'.repeat(64) }));
  const fix = { id: 'x-pay1', kind: 'correction', corrects: 'pay1', tenantId: 'T1', propertyId: 'P1', amount: -5500, date: '2026-12-01', status: 'confirmed', by: 'landlord', reason: 'Wrong tenant' };
  await assertFails(p('x-pay2').set(fix));                       // its id must name the payment
  await assertFails(p('x-pay1').set({ ...fix, reason: '' }));
  await assertFails(p('x-pay1').set({ ...fix, amount: 5500 }));
  await assertFails(as.tenant1().doc(`${L}/payments/x-pay1`).set(fix));
  await assertSucceeds(p('x-pay1').set(fix));
  await assertFails(p('x-pay1').update({ amount: -1 }));
  await assertFails(p('neg').set({ id: 'neg', tenantId: 'T1', amount: -5, status: 'confirmed' }));
});
test('a reported payment can be confirmed, but not with another amount or tenant', async () => {
  await env.withSecurityRulesDisabled((c) => c.firestore().doc(`${L}/payments/pen`).set({ id: 'pen', tenantId: 'T1', propertyId: 'P1', amount: 100, date: '2026-12-01', status: 'pending', by: 'tenant' }));
  const p = as.landlord().doc(`${L}/payments/pen`);
  await assertFails(p.update({ status: 'confirmed', amount: 900 }));
  await assertFails(p.update({ status: 'confirmed', tenantId: 'T2' }));
  await assertSucceeds(p.update({ status: 'confirmed', receipt: 'LH-2026-0011', at: 5, seal: 'a'.repeat(64) }));
  await assertFails(p.update({ status: 'pending' }));
});
test('a notice keeps its words', async () => {
  const n = as.landlord().doc(`${L}/notices/N1`);
  await assertSucceeds(n.update({ sentTo: ['T1'], seal: 'a'.repeat(64) }));
  await assertFails(n.update({ title: 'Changed' }));
  await assertFails(n.update({ audience: 'all' }));
  await assertFails(n.delete());
});
test('a document is signed once and then locked', async () => {
  const db = as.landlord(), id = 'LHD-2026-ABC234', d = db.doc(`${L}/documents/${id}`);
  const doc = { id, type: 'agreement', tenantId: 'T1', propertyId: 'P1', body: [{ p: 'Hello' }], hash: 'a'.repeat(64), status: 'awaiting' };
  await assertFails(d.set({ ...doc, nrc: '1' }));
  await assertSucceeds(d.set(doc));
  await assertFails(d.update({ body: [{ p: 'Changed' }] }));
  await assertFails(d.update({ status: 'signed', signed: { at: 1 }, hash: 'b'.repeat(64) }));
  await assertSucceeds(d.update({ status: 'signed', signed: { at: 1, by: 'Haggai' } }));
  await assertFails(d.update({ signed: { at: 2, by: 'Someone' } }));
  await assertFails(d.update({ status: 'cancelled' }));
  await assertFails(d.delete());
  const pr = db.doc(`${L}/proofs/${id}`);
  await assertSucceeds(pr.set({ id, documentId: id, hash: 'a'.repeat(64) }));
  await assertFails(pr.update({ hash: 'b'.repeat(64) }));
  await assertFails(pr.delete());
  for (const who of [as.tenant1(), as.caretaker(), as.otherLandlord(), as.nobody()]) for (const c of ['documents', 'proofs']) await assertFails(who.doc(`${L}/${c}/${id}`).get());
});
test('a scanned page is written once', async () => {
  const compat = require('firebase/compat/app');
  require('firebase/compat/firestore');
  const Blob2 = (compat.default || compat).firestore.Blob, f = as.landlord().doc(`${L}/files/LHD-2026-ABC234-1`);
  const page = { id: 'LHD-2026-ABC234-1', documentId: 'LHD-2026-ABC234', hash: 'a'.repeat(64), mime: 'image/jpeg', data: Blob2.fromUint8Array(new Uint8Array([1, 2, 3])) };
  assert.ok(Blob2);
  await assertFails(f.set({ ...page, mime: 'text/html' }));
  await assertSucceeds(f.set(page));
  await assertFails(f.set({ ...page, hash: 'b'.repeat(64) }));
  await assertFails(f.delete());
  await assertFails(as.tenant1().doc(`${L}/files/LHD-2026-ABC234-1`).get());
});
test('the delivery log only grows, and a tenant adds only their own app events', async () => {
  const line = { id: 'dl1', kind: 'notice', ref: 'N1', tenantId: 'T1', propertyId: 'P1', channel: 'app', phone: '0965123344', event: 'opened', date: '2026-12-17', at: 5 };
  const t = as.tenant1(), own = as.landlord();
  await assertSucceeds(t.doc(`${L}/deliveries/dl1`).set(line));
  await assertFails(t.doc(`${L}/deliveries/dl1`).update({ at: 6 }));
  await assertFails(own.doc(`${L}/deliveries/dl1`).update({ at: 6 }));
  await assertFails(own.doc(`${L}/deliveries/dl1`).delete());
  await assertFails(t.doc(`${L}/deliveries/dl2`).set({ ...line, id: 'dl2', tenantId: 'T2' }));
  await assertFails(t.doc(`${L}/deliveries/dl2`).set({ ...line, id: 'dl2', channel: 'whatsapp' }));
  await assertFails(t.doc(`${L}/deliveries/dl2`).set({ ...line, id: 'dl2', event: 'marked_opened' }));
  await assertSucceeds(own.doc(`${L}/deliveries/dl3`).set({ ...line, id: 'dl3', channel: 'whatsapp', event: 'handed' }));
  await assertSucceeds(t.collection(`${L}/deliveries`).where('tenantId', '==', 'T1').get());
  await assertFails(as.caretaker().collection(`${L}/deliveries`).get());
});
