/* Pay links: reading MTN / Airtel messages, and matching what the tenant sent with what the
   landlord got. Run: node tests/paylink.test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
global.window = {};
new Function(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8'))();
const LH = global.window.LH;
let n = 0; const check = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

// The networks' real wording, with made-up names, numbers and IDs
const AIRTEL_SENT = 'You have sent Money to HAGGAI MUKONKA on 0763000333.Amount K10. Txn. ID : MP261210.1039.N10003.Your available balance is K20.00';
const MTN_SENT = 'You have transferred 1.00 ZMW to Mary Banda (260765000111) from your mobile money account 10000001 at 2026-11-11 19:45:21. Your new balance: 5.00 ZMW. Message from sender: bus book payment. Message to receiver: . Financial Transaction ID: 11000000001';
const AIRTEL_GOT = 'You have received ZMW 126.00 from 770000222 JOHN PHIRI.Dial *115# to check your new Bal. TID: PP261116.1211.B10001.';
const MTN_GOT = 'Yello.You have received ZMW 1100.00 from Peter Zulu on your mobile money account at 2026-11-17 11:22:15. Message from sender: . Financial Transaction ID: 11000000002. Dial *115# to view balance. Thank you for using Momo from MTN.';
const NFS_GOT = 'Money received ZMW 600.00 from 0245971 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261117.1413.J10002';
const read = LH.readMoneyText;
const has = (m, o) => { assert.ok(m); for (const k in o) assert.strictEqual(m[k], o[k], `${k}: ${m[k]}`); };

check('Airtel sent: time comes from the ID', () => has(read(AIRTEL_SENT), { kind: 'sent', amount: 10, net: 'Airtel', toNet: 'MTN', time: '2026-12-10 10:39', ref: 'MP261210.1039.N10003' }));
check('MTN sent: time to the minute', () => has(read(MTN_SENT), { kind: 'sent', amount: 1, net: 'MTN', time: '2026-11-11 19:45', ref: '11000000001' }));
check('Airtel received: number and time', () => has(read(AIRTEL_GOT), { kind: 'received', amount: 126, net: 'Airtel', phone: '0770000222', time: '2026-11-16 12:11', nfs: false }));
check('MTN received from Airtel: name, no number', () => has(read(MTN_GOT), { kind: 'received', amount: 1100, net: 'MTN', phone: null, name: 'Peter Zulu', time: '2026-11-17 11:22' }));
check('NFS: no sender, time from the ID', () => has(read(NFS_GOT), { kind: 'received', amount: 600, net: 'Airtel', nfs: true, name: null, phone: null, time: '2026-11-17 14:13' }));
check('Nothing readable → null', () => { assert.strictEqual(read('Hello, see you at 5'), null); assert.strictEqual(read(''), null); });

const claim = (o) => Object.assign({ amount: 600, time: '2026-11-17 14:11', date: '2026-11-17', ref: '11130000001', net: 'MTN', fromPhone: '' }, o);
check('MTN → Airtel through NFS matches on amount and time', () => assert.strictEqual(LH.matchPayment(claim(), read(NFS_GOT)).verdict, 'match'));
check('IDs from different networks are not compared', () => assert.ok(!LH.matchPayment(claim(), read(NFS_GOT)).checks.some((c) => c.what === 'ref')));
check('A different amount does not match', () => assert.strictEqual(LH.matchPayment(claim({ amount: 650 }), read(NFS_GOT)).verdict, 'differs'));
check('A different day does not match', () => assert.strictEqual(LH.matchPayment(claim({ time: '2026-11-15 14:11' }), read(NFS_GOT)).verdict, 'differs'));
check('Same amount, no time given: unsure', () => assert.strictEqual(LH.matchPayment(claim({ time: '' }), read(NFS_GOT)).verdict, 'unsure'));
check('Same network, different ID: differs', () => assert.strictEqual(LH.matchPayment(claim({ amount: 126, time: '2026-11-16 12:11', net: 'Airtel', ref: 'PP261116.1211.B99999' }), read(AIRTEL_GOT)).verdict, 'differs'));
check('Pasting a sent message is caught', () => assert.strictEqual(LH.matchPayment(claim({ amount: 10 }), read(AIRTEL_SENT)).verdict, 'differs'));

// The Android app's Check: pick the right messages from the landlord's inbox
const ms = (t) => new Date(t).getTime();
const inbox = [
  { from: 'AirtelMoney', body: NFS_GOT, date: ms('2026-11-17T14:13:30') },
  { from: 'AirtelMoney', body: NFS_GOT.replace('CI261117.1413', 'CI261115.0900'), date: ms('2026-11-15T09:00:10') },
  { from: 'AirtelMoney', body: NFS_GOT.replace('600.00', '1,600.00'), date: ms('2026-11-17T14:12:00') },
  { from: 'MoMo', body: MTN_GOT, date: ms('2026-11-17T11:22:30') },
  { from: 'AirtelMoney', body: AIRTEL_SENT, date: ms('2026-11-17T14:12:00') },
];
check('Check finds the NFS message without the tenant\'s name, closest first', () => {
  const r = LH.findPaymentSms(claim(), inbox);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].result.verdict, 'match'); assert.ok(r[0].body.includes('1413'));
});
check('Check reads K1,100 and K1100 as the same amount, never part of a bigger one', () => {
  assert.strictEqual(LH.findPaymentSms(claim({ amount: 1100, time: '2026-11-17 11:21', net: 'Airtel' }), inbox).length, 1);
  assert.strictEqual(LH.findPaymentSms(claim({ amount: 100 }), inbox).length, 0);
});
check('Check: a message with no time in it uses when it arrived', () => {
  const r = LH.findPaymentSms(claim({ amount: 50 }), [{ from: 'Zamtel', body: 'You have received K50.00 from 0955123456.', date: ms('2026-11-17T14:15:00') }]);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].got.net, 'Zamtel'); assert.strictEqual(r[0].result.verdict, 'match');
});

// Every "money received" wording the landlord gave (15 Dec 2026), with made-up names, numbers and IDs
const SMS = {
  bankToAirtel: ['AirtelMoney', 'You have received K155 from PERSONAL. Txn. ID: CI261213.1317.G10001. Reason: Airtime.', '2026-12-13T13:17:20'],
  bankToAirtel2: ['AirtelMoney', 'Money received ZMW 155.00 from 0245970 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261213.1317.G10001', '2026-12-13T13:17:22'],
  mtnToAirtel: ['AirtelMoney', 'You have received K30 from RUTH TEMBO. Txn. ID: CI261208.1546.B10004. Reason: Data.', '2026-12-08T15:46:20'],
  mtnToAirtel2: ['AirtelMoney', 'Money received ZMW 30.00 from 0245970 NFS SETTLEMENT ACCOUNT. Dial *115# to check balance. Deposits are free. TID: CI261208.1546.B10004', '2026-12-08T15:46:10'],
  airtelToAirtel: ['AirtelMoney', 'You have received ZMW 120.00 from 977000333 RUTH TEMBO.Dial *115# to check your new Bal. TID: PP261207.1401.O10002.', '2026-12-07T14:01:20'],
  airtelToMtn: ['MoMo', 'Yello.You have received ZMW 30.00 from Airtel NFS - Ruth Tembo (XXXXXXX0333) on your mobile money account at 2026-12-13T13:40:44.830. Message from sender: MP261213.1340.H10003. Financial Transaction ID: 11000000003', '2026-12-13T13:40:50'],
  airtelToMtn2: ['MoMo', 'Yello.You have received ZMW 30.00 from AIRTEL NFS  on your mobile money account at 2026-12-13 13:40:44. Message from sender: . Financial Transaction ID: 11000000003. Dial *115# to view balance. Thank you for using Momo from MTN.', '2026-12-13T13:40:52'],
  mtnToMtn: ['MoMo', 'Yello.You have received ZMW 150.00 from Peter Zulu on your mobile money account at 2026-11-12 12:41:46. Message from sender: . Financial Transaction ID: 11000000004. Dial *115# to view balance. Thank you for using Momo from MTN.', '2026-11-12T12:41:50'],
  toZamtel: ['Zamtel', 'Dear JOHN PHIRI, you have received ZMW 45.00 from ruth tembo - 977000333 on 04-11-2026 22:57:02 under Txn ID: BBTGXXLP. Your account balance is now ZMW 46.00. Manage your money smarter download the MyZamtel App today!', '2026-11-04T22:57:10'],
};
const box = Object.values(SMS).map(([from, body, d]) => ({ from, body, date: ms(d) }));
const ruth = (o) => Object.assign({ amount: 30, time: '2026-12-13 13:40', date: '2026-12-13', ref: '', net: '', fromPhone: '', names: ['Ruth Tembo'], phones: ['0977000333'] }, o);
const bodyOf = (k) => SMS[k][1];
check('Every format: network, amount, time, ID and sender', () => {
  has(read(bodyOf('bankToAirtel')), { amount: 155, net: 'Airtel', name: 'PERSONAL', time: '2026-12-13 13:17', ref: 'CI261213.1317.G10001' });
  has(read(bodyOf('mtnToAirtel')), { amount: 30, net: 'Airtel', name: 'RUTH TEMBO', time: '2026-12-08 15:46' });
  has(read(bodyOf('airtelToAirtel')), { amount: 120, net: 'Airtel', name: 'RUTH TEMBO', phone: '0977000333', time: '2026-12-07 14:01' });
  has(read(bodyOf('airtelToMtn')), { amount: 30, net: 'MTN', name: 'Ruth Tembo', tail: '0333', senderRef: 'MP261213.1340.H10003', ref: '11000000003', time: '2026-12-13 13:40' });
  has(read(bodyOf('airtelToMtn2')), { amount: 30, net: 'MTN', name: null, ref: '11000000003', time: '2026-12-13 13:40' });
  has(read(bodyOf('mtnToMtn')), { amount: 150, net: 'MTN', name: 'Peter Zulu', ref: '11000000004', time: '2026-11-12 12:41' });
  has(read(bodyOf('toZamtel')), { amount: 45, net: 'Zamtel', name: 'ruth tembo', phone: '0977000333', ref: 'BBTGXXLP', time: '2026-11-04 22:57', date: '2026-11-04' });
});
check('Check finds exactly one message for every format', () => {
  const one = (c, k, also) => { const r = LH.findPaymentSms(c, box); assert.strictEqual(r.length, 1, k); assert.strictEqual(r[0].body, bodyOf(k)); assert.deepStrictEqual(r[0].also, also ? [bodyOf(also)] : []); assert.strictEqual(r[0].result.verdict, 'match', k); };
  one(ruth(), 'airtelToMtn', 'airtelToMtn2');
  one(ruth({ time: '2026-12-08 15:45', date: '2026-12-08' }), 'mtnToAirtel', 'mtnToAirtel2'); // the one with the name leads, whichever came first
  one(ruth({ amount: 120, time: '2026-12-07 14:01', date: '2026-12-07' }), 'airtelToAirtel');
  one(ruth({ amount: 150, time: '2026-11-12 12:41', date: '2026-11-12', names: ['Peter Zulu'], phones: [] }), 'mtnToMtn');
  one(ruth({ amount: 45, time: '2026-11-04 22:57', date: '2026-11-04' }), 'toZamtel');
});
check('Bank transfer named PERSONAL: shown, but the landlord is told to look', () => {
  const r = LH.findPaymentSms(ruth({ amount: 155, time: '2026-12-13 13:17' }), box); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].result.verdict, 'unsure');
});
check('30 minutes either side, not more; "days around" looks wider', () => {
  const at = (t) => LH.findPaymentSms(ruth({ time: `2026-12-13 ${t}` }), box).length;
  assert.deepStrictEqual(['13:10', '14:10', '13:09', '14:11'].map(at), [1, 1, 0, 0]);
  const w = LH.findPaymentSms(ruth({ time: '2026-12-13 18:00' }), box, { wide: true }); assert.strictEqual(w.length, 1); assert.notStrictEqual(w[0].result.verdict, 'match');
});
check('The tenant\'s Airtel ID inside the MTN message is an exact match; a different one is not', () => {
  const c = ruth({ net: 'Airtel', ref: 'mp261213.1340.h10003', names: ['Someone Else'], phones: [] });
  const r = LH.findPaymentSms(c, box); assert.strictEqual(r[0].result.verdict, 'match'); assert.ok(r[0].result.checks.some((x) => x.what === 'ref' && x.ok));
  assert.strictEqual(LH.findPaymentSms(Object.assign(c, { ref: 'MP261213.1340.H99999' }), box)[0].result.verdict, 'differs');
});
check('Two tenants, same amount, minutes apart: the name decides; without one the landlord chooses', () => {
  const other = { from: 'MoMo', body: bodyOf('mtnToMtn').replace('150.00', '30.00').replace('2026-11-12 12:41:46', '2026-12-13 13:45:00').replace('11000000004', '11000000009'), date: ms('2026-12-13T13:45:05') };
  const r = LH.findPaymentSms(ruth(), [...box, other]); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].got.name, 'Ruth Tembo');
  const none = ruth({ names: [], phones: [] }), two = LH.findPaymentSms(none, [...box, other]);
  assert.strictEqual(two.length, 2); two.forEach((x) => assert.strictEqual(x.result.verdict, 'unsure'));
  assert.strictEqual(LH.findPaymentSms(none, [...box, other], { used: (g) => g.ref === '11000000009' }).length, 1);
});
check('Never from a phone number, and never another company with its own wording', () => {
  ['+260977000333', '0977000333', ''].forEach((from) => assert.strictEqual(LH.findPaymentSms(ruth(), [{ from, body: bodyOf('airtelToMtn'), date: ms('2026-12-13T13:40:50') }]).length, 0));
  assert.strictEqual(LH.findPaymentSms(ruth(), [{ from: 'Zanaco', body: 'You have received ZMW 30.00 from Ruth Tembo. Ref 8812345.', date: ms('2026-12-13T13:40:50') }]).length, 0);
});
check('A network message under another sender name or a short code is known by its exact wording', () => {
  const as = (k, from) => [{ from, body: bodyOf(k), date: ms(SMS[k][2]) }];
  const nets = { bankToAirtel: 'Airtel', bankToAirtel2: 'Airtel', mtnToAirtel: 'Airtel', airtelToAirtel: 'Airtel', airtelToMtn: 'MTN', airtelToMtn2: 'MTN', mtnToMtn: 'MTN', toZamtel: 'Zamtel' };
  for (const k in nets) { assert.strictEqual(LH.formatNet(bodyOf(k)), nets[k], k); const g = read(bodyOf(k)); for (const from of ['115', 'AM']) assert.strictEqual(LH.findPaymentSms({ amount: g.amount, time: g.time, date: g.date }, as(k, from)).length, 1, k + from); }
  ['+260977000333', '0977000333', '977000333'].forEach((f) => assert.strictEqual(LH.findPaymentSms(ruth(), as('airtelToMtn', f)).length, 0));
  ['You have received K500 from John, please confirm', 'You have received ZMW 30.00 in your bank account. Ref: 12345678'].forEach((t) => assert.strictEqual(LH.formatNet(t), null));
});
check('Zamtel sent: the ID has letters only, the date is day first', () => has(read('You have sent ZMW 45.00 to John Phiri - 955000111 on 04-11-2026 22:57:02 under Txn ID: BBTGXXLP.'), { kind: 'sent', amount: 45, ref: 'BBTGXXLP', time: '2026-11-04 22:57' }));

// Every "money sent" wording the landlord gave (17 Dec 2026), with made-up names, numbers and IDs. The Zamtel ones are drafts.
const ZAM = (to, id) => `You have sent ZMW 1,500.00 to ${to} on 17/12/2026 at 22:03. Fee: ZMW 2.50. New balance: ZMW 80.00. ${id}.`;
const SENT = {
  zamtelZamtel: [ZAM('John Phiri (0955000111)', 'Trans ID: 7845123690'), { amount: 1500, net: 'Zamtel', toName: 'John Phiri', toPhone: '0955000111', ref: '7845123690', time: '2026-12-17 22:03' }],
  zamtelAirtel: [ZAM('John Phiri - 0977000111 (Airtel Money)', 'Ref: BBTGXXLP'), { amount: 1500, net: 'Zamtel', toName: 'John Phiri', toPhone: '0977000111', ref: 'BBTGXXLP', time: '2026-12-17 22:03' }],
  zamtelMtn: [ZAM('John Phiri - 0767000111 (MTN MoMo)', 'Ref: 7845123690'), { amount: 1500, net: 'Zamtel', toPhone: '0767000111', ref: '7845123690' }],
  mtnOther: ["Y'ello. Payment of ZMW 1.00 to AIRTEL NFS successful at 2026-12-17 22:03:07.Message:- RUTH TEMBO,Rent. Your new balance: 316.59 ZMW.Financial Transaction ID: 11000000951. Enjoy quicker & easier transactions on the MoMo app. Visit https://linktr.ee/MTNZambia to download.", { amount: 1, net: 'MTN', toName: 'RUTH TEMBO', nameUnsure: true, toPhone: null, ref: '11000000951', time: '2026-12-17 22:03' }],
  mtnMtn: [MTN_SENT, { amount: 1, net: 'MTN', toName: 'Mary Banda', nameUnsure: false, toPhone: '0765000111' }],
  airtelOther1: ['Payment of ZMW 300.00 Till Number MNOWALLET NFS SETTLEMENT ACCOUNT. Airtel Money bal is ZMW 18.31. TID : MP261217.2158.I60001.', { amount: 300, net: 'Airtel', toName: null, ref: 'MP261217.2158.I60001', time: '2026-12-17 21:58' }],
  airtelOther2: ['You have sent Money to JOHN PHIRI on 0763000333.Amount K300. Txn. ID : MP261217.2158.I60001.Your available balance is K18.31', { amount: 300, net: 'Airtel', toName: 'JOHN PHIRI', toPhone: '0763000333', ref: 'MP261217.2158.I60001', time: '2026-12-17 21:58' }],
  airtelAirtel: ['Money sent to MARY BANDA on 770000222.Amount ZMW 1.00. Your bal is ZMW 69.03.TID: PP261215.1526.I80002.', { amount: 1, net: 'Airtel', toName: 'MARY BANDA', toPhone: '0770000222', ref: 'PP261215.1526.I80002', time: '2026-12-15 15:26' }],
};
check('Sent: every wording gives the amount, network, time and ID', () => { for (const k in SENT) { has(read(SENT[k][0]), { kind: 'sent', ...SENT[k][1] }); has(read(SENT[k][0].replace(/ /g, '\n')), { kind: 'sent', ...SENT[k][1] }); } });
check('Sent: Airtel\'s two messages pasted together, either way round, are one payment', () => {
  const [a, b] = [SENT.airtelOther1[0], SENT.airtelOther2[0]];
  [`1. ${a}\n2. ${b}`, `${b}\n${a}`].forEach((t) => has(read(t), SENT.airtelOther2[1]));
});
check('Sent: a payment that failed is not read as paid', () => assert.strictEqual(read("Y'ello. Payment of ZMW 1.00 to AIRTEL NFS failed at 2026-12-17 22:03:07. Financial Transaction ID: 11000000951"), null));
check('Sent from one network, received on another: the landlord\'s Check matches them', () => {
  const pair = (k, from, body) => { const m = read(SENT[k][0]); const r = LH.findPaymentSms({ ...m, names: ['Ruth Tembo'], phones: [] }, [{ from, body, date: ms('2026-12-17T22:04:00') }]); assert.strictEqual(r.length, 1, k); assert.strictEqual(r[0].result.verdict, 'match', k); };
  pair('mtnOther', 'AirtelMoney', 'You have received K1 from RUTH TEMBO. Txn. ID: CI261217.2203.B10004. Reason: Rent.');
  pair('zamtelAirtel', 'AirtelMoney', 'You have received K1500 from RUTH TEMBO. Txn. ID: CI261217.2203.B10005. Reason: Rent.');
  pair('airtelOther1', 'MoMo', 'Yello.You have received ZMW 300.00 from Airtel NFS - Ruth Tembo (XXXXXXX0333) on your mobile money account at 2026-12-17T21:58:44.830. Message from sender: MP261217.2158.I60001. Financial Transaction ID: 11000000960');
});

const q = (o) => Object.assign({ amounts: [600], phones: ['0977000001'], names: ['Mary Phiri'] }, o);
check('Landlord checks alone: NFS message found by amount, to be looked at', () => {
  const r = LH.findTenantSms(q(), inbox); assert.strictEqual(r.length, 2); r.forEach((x) => assert.strictEqual(x.result.verdict, 'unsure')); assert.ok(r[0].body.includes('1413'));
});
check('Landlord checks alone: own number or name matches, part payments too', () => {
  const r = LH.findTenantSms(q({ amounts: [1100], names: ['Peter Zulu'] }), inbox); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].result.verdict, 'match');
  const part = LH.findTenantSms(q({ amounts: [2000], names: ['Zulu Peter'] }), inbox); assert.strictEqual(part[0].got.amount, 1100); assert.strictEqual(part[0].result.verdict, 'unsure');
});
check('Landlord checks alone: someone else with the same amount is not a match; skip leaves one out', () => {
  assert.strictEqual(LH.findTenantSms(q({ amounts: [1100] }), inbox)[0].result.verdict, 'differs');
  assert.strictEqual(LH.findTenantSms(q({ skip: (g) => g.ref === 'CI261117.1413.J10002' }), inbox).length, 1);
  assert.strictEqual(LH.findTenantSms(q({ amounts: [1100], names: ['Peter'] }), inbox)[0].result.verdict, 'differs');
});

check('Reminder carries the link only when there is one', () => {
  const o = { name: 'Mary', amount: 'K600', unit: 'Flat 1', due: new Date(2026, 11, 20), late: false, phone: '0966 123 456' };
  assert.ok(LH.reminderText({ ...o, link: 'https://x/#/pay/abc' }).includes('https://x/#/pay/abc')); assert.ok(!/undefined|null/.test(LH.reminderText(o)));
});
check('Link codes are long and different', () => { const s = new Set(Array.from({ length: 500 }, LH.payToken)); assert.strictEqual(s.size, 500); s.forEach((x) => assert.ok(/^[A-Za-z2-9]{22}$/.test(x))); });
console.log(`\n${n} checks passed`);
