/* Tests for legal records and documents (docs.js): fingerprints, corrections, templates, QR codes and PDFs.
   Run: node tests/docs.test.js */
const assert = require('assert'), fs = require('fs'), path = require('path'), nodeCrypto = require('crypto');
global.window = {};
if (!global.crypto) global.crypto = nodeCrypto.webcrypto;
const run = (f) => new Function(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))();
run('core.js'); run('docs.js');
const LH = global.window.LH;

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e.stack || e)); }
}
const today = LH.parse('2026-12-17'), state = LH.seed(today), T = (id) => state.tenants.find((t) => t.id === id);
const answers = (type, c) => {
  const f = {};
  type.fields(c).forEach((x) => { f[x.k] = x.def !== '' ? x.def : x.type === 'money' || x.type === 'number' ? 100 : 'Some (bracketed) words'; });
  return f;
};

console.log('Fingerprints');
check('SHA-256 agrees with Node at every length around a block', () => {
  for (let n = 0; n < 200; n++) {
    const s = 'Kwacha é “’'.repeat(20).slice(0, n);
    assert.strictEqual(LH.sha256(s), nodeCrypto.createHash('sha256').update(s).digest('hex'));
  }
  const big = nodeCrypto.randomBytes(100001);
  assert.strictEqual(LH.sha256(new Uint8Array(big)), nodeCrypto.createHash('sha256').update(big).digest('hex'));
});
check('confirmed payments and notices are sealed once; pending ones are not', () => {
  assert.strictEqual(LH.sealRecords(state), true);
  assert.strictEqual(LH.sealRecords(state), false);
  assert.ok(state.payments.every((p) => (p.status === 'confirmed') === !!p.seal));
  assert.ok(state.notices.every((n) => LH.checkSeal('notice', n) === 'ok'));
});
check('a changed amount or date shows; the order of the fields does not matter', () => {
  const p = { ...state.payments[0] };
  assert.strictEqual(LH.checkSeal('payment', p), 'ok');
  assert.strictEqual(LH.checkSeal('payment', { ...p, amount: p.amount + 1 }), 'changed');
  assert.strictEqual(LH.checkSeal('payment', { ...p, date: '2026-01-01' }), 'changed');
  assert.strictEqual(LH.checkSeal('payment', Object.fromEntries(Object.entries({ ...p, _o: 9, propertyId: 'P1' }).reverse())), 'ok');
});

console.log('Checking a receipt');
check('a receipt is found by its number, however it is typed', () => {
  const p = state.payments.find((x) => x.status === 'confirmed' && x.receipt);
  const [, year, n] = p.receipt.split('-');
  [p.receipt, p.receipt.toLowerCase(), ` ${p.receipt.replace(/-/g, ' ')} `, `${year}-${Number(n)}`, p.receipt.replace(/-/g, '–')].forEach((q) => {
    const f = LH.findReceipt(state, q);
    assert.ok(f, q); assert.strictEqual(f.payment.id, p.id); assert.strictEqual(f.by, 'number');
  });
});
check('a receipt is found by the fingerprint printed on it, or the whole one', () => {
  const p = state.payments.find((x) => x.status === 'confirmed' && x.seal);
  [LH.shortPrint(p.seal), LH.shortPrint(p.seal).toLowerCase().replace(/ /g, ''), p.seal].forEach((q) => {
    const f = LH.findReceipt(state, q);
    assert.ok(f, q); assert.strictEqual(f.payment.id, p.id); assert.strictEqual(f.by, 'fingerprint');
  });
  assert.ok(LH.printMatches(p, LH.shortPrint(p.seal)));
  assert.ok(!LH.printMatches(p, LH.shortPrint(p.seal).slice(0, 9)), 'too short to count');
  const other = state.payments.find((x) => x.seal && x.id !== p.id);
  assert.ok(!LH.printMatches(p, LH.shortPrint(other.seal)));
});
check('unknown numbers, pending payments and empty searches find nothing', () => {
  assert.strictEqual(LH.findReceipt(state, 'LH-1999-0001'), null);
  assert.strictEqual(LH.findReceipt(state, ''), null);
  assert.strictEqual(LH.findReceipt(state, 'LH'), null);
  assert.strictEqual(LH.findReceipt(state, 'ffff ffff ffff ffff'), null);
  const s = JSON.parse(JSON.stringify(state)), p = s.payments.find((x) => x.receipt);
  p.status = 'pending';
  assert.strictEqual(LH.findReceipt(s, p.receipt), null);
});

console.log('Corrections');
check('a correction takes the payment back off and leaves the original as it was', () => {
  const s = JSON.parse(JSON.stringify(state)), t = s.tenants[0], before = LH.account(s, t, today);
  const p = before.payments[before.payments.length - 1], copy = JSON.stringify(p);
  s.payments.push(LH.correctionFor(p, 'Wrong tenant', 'Haggai', 1));
  const a = LH.account(s, t, today);
  assert.strictEqual(a.balance, before.balance + p.amount);
  assert.strictEqual(JSON.stringify(s.payments.find((x) => x.id === p.id)), copy);
  assert.ok(LH.correctionOf(s, p.id));
  assert.strictEqual(LH.standing(a.payments).length, before.payments.length - 1);
  assert.strictEqual(LH.rentRecord(s, t, today).totalPaid, before.paid - p.amount);
});

console.log('Documents');
check('all 17 planned documents are there', () => {
  assert.strictEqual(LH.DOCS.length, 17);
  assert.strictEqual(new Set(LH.DOCS.map((d) => d.id)).size, 17);
});
const listInList = (v) => (Array.isArray(v) ? v.some((x) => Array.isArray(x) || listInList(x)) : v && typeof v === 'object' ? Object.values(v).some(listInList) : false);
LH.DOCS.forEach((type) => check(`${type.name}: fills in, matches its fingerprint and makes a PDF`, () => {
  ['T1', 'T6', 'T7'].forEach((id) => { // up to date, in arrears, paying by the term
    const c = LH.docContext(state, T(id), today), f = answers(type, c);
    assert.strictEqual(LH.docProblem(type, c, f), '');
    const d = LH.makeDocument(state, { id: LH.docId(2026), type: type.id, fields: f, tenant: T(id), mode: 'print', today, witness: { name: 'Ruth Zimba', phone: '096 111 2222' } });
    assert.ok(!/undefined|NaN|null|\[object/.test(JSON.stringify(d.body)), JSON.stringify(d.body));
    assert.ok(!listInList(d), 'the online database refuses a list inside a list');
    assert.ok(LH.checkDocument(d) && LH.checkDocument(JSON.parse(JSON.stringify(d))));
    assert.ok(!LH.checkDocument({ ...d, date: '2020-01-01' }) && !LH.checkDocument({ ...d, witness: null }));
    const pdf = Buffer.from(LH.documentPdf(d)).toString('latin1');
    assert.ok(pdf.startsWith('%PDF-1.4') && pdf.endsWith('%%EOF'));
    assert.ok(pdf.includes(d.id) && pdf.includes(d.hash) && pdf.includes('Witness: Ruth Zimba'));
  });
}));
check('an empty answer is caught', () => {
  const c = LH.docContext(state, T('T1'), today);
  assert.ok(/New rent/.test(LH.docProblem(LH.docType('increase'), c, { old: 1, from: '2027-01-01' })));
});
check('a payment plan adds up exactly', () => {
  const b = LH.docType('plan').build(LH.docContext(state, T('T6'), today), { amount: 1000, parts: 3, first: '2026-12-31', gap: 'month' });
  assert.deepStrictEqual(b[1].table.rows.map((r) => r.c[2]), ['K333.33', 'K333.33', 'K333.34']);
  assert.strictEqual(b[1].table.rows[2].c[1], '28 February 2027');
});
check('a statement ends on the balance the app shows', () => {
  const c = LH.docContext(state, T('T6'), today), rows = LH.docType('statement').build(c, { from: '2026-09-01', to: '2026-12-17' })[1].table.rows;
  assert.ok(c.balance > 0);
  assert.strictEqual(rows[rows.length - 1].c[4], LH.money(c.balance));
});
check('a clearance letter is refused while rent is owed', () => assert.ok(LH.docType('clearance').needs(LH.docContext(state, T('T6'), today))));
check('a signature is tied to its document and its pages', () => {
  const c = LH.docContext(state, T('T1'), today), d = LH.makeDocument(state, { id: LH.docId(2026), type: 'reminder', fields: answers(LH.docType('reminder'), c), tenant: T('T1'), mode: 'print', today });
  d.signed = { how: 'print', by: 'Haggai', at: 5, files: [{ id: 'f', hash: 'aa' }] }; d.signed.hash = LH.signaturePrint(d, d.signed);
  assert.ok(LH.checkSignature(d));
  d.signed.files[0].hash = 'ab'; assert.ok(!LH.checkSignature(d));
});
check('a scanned code is matched to its document', () => {
  assert.deepStrictEqual(LH.readDocQr('LHDOC:LHD-2026-ABC234:0123456789ab'), { id: 'LHD-2026-ABC234', print: '0123456789ab' });
  assert.strictEqual(LH.readDocQr('https://example.com'), null);
});

check('wording typed by the landlord is used, tidied and fingerprinted', () => {
  const c = LH.docContext(state, T('T1'), today), fields = answers(LH.docType('agreement'), c), o = { id: LH.docId(2026), type: 'agreement', fields, tenant: T('T1'), mode: 'print', today, at: 5 };
  const first = LH.makeDocument(state, o), body = LH.cleanBody([{ h: ' Pets ' }, { p: '' }, { p: 'No pets.' }, { list: ['one', ' '] }, { kv: [{ k: 'Rent', v: 'K1' }, { k: '', v: '' }] }]);
  assert.deepStrictEqual(body, [{ h: 'Pets' }, { p: 'No pets.' }, { list: ['one'] }, { kv: [{ k: 'Rent', v: 'K1' }] }]);
  const d = LH.makeDocument(state, { ...o, title: 'House rules', body });
  assert.strictEqual(d.title, 'House rules'); assert.deepStrictEqual(d.body, body); assert.notStrictEqual(d.hash, first.hash); assert.ok(LH.checkDocument(d)); assert.ok(LH.documentPdf(d).length > 500);
  assert.deepStrictEqual(LH.cleanBody(first.body), first.body); // saving without changes changes nothing
  assert.deepStrictEqual(LH.makeDocument(state, { ...o, fields: undefined, body }).body, body);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
