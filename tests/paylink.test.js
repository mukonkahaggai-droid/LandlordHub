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

check('Reminder carries the link only when there is one', () => {
  const o = { name: 'Mary', amount: 'K600', unit: 'Flat 1', due: new Date(2026, 11, 20), late: false, phone: '0966 123 456' };
  for (const l of ['en', 'bem', 'nya']) { assert.ok(LH.reminderText(l, { ...o, link: 'https://x/#/pay/abc' }).includes('https://x/#/pay/abc')); assert.ok(!/undefined|null/.test(LH.reminderText(l, o))); }
});
check('Link codes are long and different', () => { const s = new Set(Array.from({ length: 500 }, LH.payToken)); assert.strictEqual(s.size, 500); s.forEach((x) => assert.ok(/^[A-Za-z2-9]{22}$/.test(x))); });
console.log(`\n${n} checks passed`);
