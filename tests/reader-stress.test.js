/* Stress test for the tenant-side payment reader: 150+ "money sent" pop-ups (and pop-ups that must be
   ignored), built from the real Airtel and MTN wording with different amounts, names, numbers, IDs,
   dates and notes. Each is checked for: is it rent to the landlord? the amount, the transaction ID.
   Run: node tests/reader-stress.test.js        (writes the cases to a file the Android test can read)
   Fixed seed, so the same messages are made every run. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
global.window = {};
new Function(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8'))();
const LH = global.window.LH;

// A small seeded random generator (same results every run).
let seed = 20261211;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const digits = (n) => Array.from({ length: n }, () => int(0, 9)).join('');

const LANDLORD = 'Haggai Mukonka';
const SAVED = ['H MUKONKA']; // a name the landlord saved as the one on their line
const LANDLORD_SPELLINGS = ['HAGGAI MUKONKA', 'Haggai Mukonka', 'haggai mukonka', 'H MUKONKA', 'MUKONKA HAGGAI'];
const OTHERS = ['Mary Banda', 'JOHN BANDA', 'John Phiri', 'MARY PHIRI', 'Haggai Banda', 'J MUKONKA', 'Chanda Mulenga', 'MUKONKA'];
const phone = () => pick(['097', '077', '096', '076', '095', '075']) + digits(7);
const amountOf = () => pick([int(1, 99), int(100, 999), int(1000, 9999), int(10000, 50000), Number((int(100, 99999) / 100).toFixed(2))]);
const fmt = (n, style) => {
  const two = n.toFixed(2), comma = (x) => x.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return style === 'int' && Number.isInteger(n) ? String(n) : style === 'comma' ? comma(two) : two;
};

const cases = [];
// Some phones break pop-ups over lines, double some spaces, or show them in small letters.
const mess = (b) => { const r = rnd(); if (r < 0.15) return b.replace(/\. /g, '.\n'); if (r < 0.25) return b.replace(/ /g, (x) => (rnd() < 0.2 ? '  ' : x)); if (r < 0.32) return b.toLowerCase(); return b; };
const add = (c) => cases.push({ ...c, body: mess(c.body), ref: c.ref && c.ref, refLower: false });

// ---- Airtel Money (real shape): "You have sent Money to NAME on 07xxxxxxxx.Amount K10. Txn. ID : MP….Your available balance is K11.15"
for (let i = 0; i < 100; i++) {
  const toLandlord = rnd() < 0.6, name = toLandlord ? pick(LANDLORD_SPELLINGS) : pick(OTHERS), n = amountOf(), ph = phone();
  const id = `${pick(['MP', 'CI', 'PP'])}${int(240101, 261231)}.${digits(4)}.${pick('ABCDEFGHJKMNPQRSTUVWXYZ'.split(''))}${digits(5)}`;
  const bal = (int(0, 999999) / 100).toFixed(2);
  const amt = fmt(n, pick(['int', 'comma', 'two']));
  const body = pick([
    `You have sent Money to ${name} on ${ph}.Amount K${amt}. Txn. ID : ${id}.Your available balance is K${bal}`,
    `You have sent Money to ${name} on ${ph}. Amount K${amt}. Txn. ID: ${id}. Your available balance is K${bal}`,
    `You have sent Money to ${name} on ${ph}.Amount ZMW ${amt}. Txn. ID : ${id}.Your available balance is ZMW ${bal}`,
  ]);
  add({ from: pick(['AirtelMoney', 'Airtel Money', 'AIRTELMONEY', 'airtel money']), body, rent: toLandlord, amount: n, ref: id, kind: 'Airtel sent' });
}

// ---- MTN MoMo (real shape): "You have transferred 1.00 ZMW to Name (2607…) from your mobile money account 8047… at 2026-11-11 19:45:21. …"
for (let i = 0; i < 100; i++) {
  const toLandlord = rnd() < 0.6, name = toLandlord ? pick(LANDLORD_SPELLINGS) : pick(OTHERS), n = amountOf(), ph = '260' + phone().slice(1);
  const id = digits(11), bal = (int(0, 999999) / 100).toFixed(2), d = `2026-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`;
  const note = pick(['bus book payment', 'rent', 'rent for December K1500', 'December rent', '', 'school fees to Mary', 'for transport']);
  const amt = fmt(n, pick(['two', 'comma']));
  const body = `You have transferred ${amt} ZMW to ${name} (${ph}) from your mobile money account ${digits(8)} at ${d} ${String(int(0, 23)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}. Your new balance: ${bal} ZMW. Message from sender: ${note}. Message to receiver: . Financial Transaction ID: ${id}`;
  add({ from: pick(['MoMo', 'MTN MoMo', 'MTN', 'momo']), body, rent: toLandlord, amount: n, ref: id, date: d, kind: 'MTN sent' });
}

// ---- Zamtel-style (wording not yet confirmed from a real message)
for (let i = 0; i < 30; i++) {
  const toLandlord = rnd() < 0.6, name = toLandlord ? pick(LANDLORD_SPELLINGS) : pick(OTHERS), n = amountOf(), ph = '095' + digits(7), id = 'ZK' + digits(8);
  const amt = fmt(n, pick(['two', 'comma']));
  const body = pick([
    `You have sent K${amt} to ${ph} ${name}. Transaction ID: ${id}. Your new balance is K${(int(0, 99999) / 100).toFixed(2)}`,
    `You have sent ZMW ${amt} to ${name} ${ph}. Ref: ${id}. New balance ZMW ${(int(0, 99999) / 100).toFixed(2)}`,
  ]);
  add({ from: pick(['Zamtel', 'Zamtel Kwacha', 'ZAMTEL']), body, rent: toLandlord, amount: n, ref: id, kind: 'Zamtel-style sent' });
}

// ---- Must be ignored: not money sent to anyone (or not from the network itself)
const IGNORE = [
  () => ['AirtelMoney', `You have received ZMW ${fmt(amountOf(), 'two')} from ${digits(9)} HAGGAI MUKONKA.Dial *115# to check your new Bal. TID: PP${digits(6)}.${digits(4)}.B${digits(5)}.`],
  () => ['MoMo', `Y'ello. You have received ${fmt(amountOf(), 'two')} ZMW from Haggai Mukonka (260${digits(9)}). Financial Transaction ID: ${digits(11)}`],
  () => ['AirtelMoney', `You have sent K${int(5, 50)} airtime to ${phone()}. Your balance is K${int(1, 99)}`],
  () => ['MoMo', `You have bought a data bundle of K${int(10, 100)} for ${phone()}. New balance: ${int(1, 999)}.00 ZMW`],
  () => ['AirtelMoney', `Cash out of ZMW ${int(100, 2000)}.00 to agent HAGGAI MUKONKA successful. Fee ZMW 10.00`],
  () => ['MoMo', `Withdraw of ${int(100, 2000)}.00 ZMW at agent Haggai Mukonka successful. Financial Transaction ID: ${digits(11)}`],
  () => [phone(), `You have sent Money to HAGGAI MUKONKA on 0763056780.Amount K${int(1, 9000)}. Txn. ID : MP261210.1039.N${digits(5)}.Your available balance is K11.15`], // a text from a person
  () => ['Mum', `You have sent Money to HAGGAI MUKONKA on 0763056780.Amount K${int(1, 9000)}. Txn. ID : MP261210.1039.N${digits(5)}.`],
  () => ['AirtelMoney', 'Your available balance is K11.15'],
  () => ['MoMo', 'Your one-time code is ' + digits(6)],
];
for (let i = 0; i < 60; i++) { const [from, body] = IGNORE[i % IGNORE.length](); add({ from, body, rent: false, ignore: true, kind: 'must ignore' }); }

// ---- The checks
let passed = 0; const fails = [];
cases.forEach((c, i) => {
  try {
    const m = LH.readSentPopup(c.from, c.body);
    const rent = !!m && LH.paidToLandlord(m, [LANDLORD, ...SAVED]);
    assert.strictEqual(rent, c.rent, `rent to landlord: got ${rent}, want ${c.rent}`);
    if (c.ignore) assert.strictEqual(m && LH.paidToLandlord(m, [LANDLORD, ...SAVED]), m ? false : null, 'should not count');
    if (!c.ignore) {
      assert.ok(m, 'should be read as money sent');
      assert.strictEqual(m.amount, c.amount, `amount: got ${m.amount}, want ${c.amount}`);
      assert.strictEqual(m.ref, c.ref, `transaction ID: got ${m.ref}, want ${c.ref}`);
      if (c.date) assert.strictEqual(m.date, c.date, `date: got ${m.date}, want ${c.date}`);
    }
    passed++;
  } catch (e) { fails.push({ n: i + 1, kind: c.kind, from: c.from, body: c.body, why: e.message }); }
});

// Cases for the Android filter test (tab-separated: from, body, should it be kept).
const keepOnPhone = (c) => !c.ignore || false;
fs.writeFileSync(process.env.READER_CASES || path.join(require('os').tmpdir(), 'reader-cases.tsv'),
  cases.map((c) => [c.from, c.body.replace(/\t/g, ' ').replace(/\n/g, '\\n'), keepOnPhone(c) ? 1 : 0].join('\t')).join('\n'));
// Cases for the end-to-end app test.
if (process.env.READER_JSON) fs.writeFileSync(process.env.READER_JSON, JSON.stringify(cases));

const by = {}; cases.forEach((c) => { by[c.kind] = (by[c.kind] || 0) + 1; });
console.log(`Messages: ${cases.length} (${Object.entries(by).map(([k, v]) => `${v} ${k}`).join(', ')})`);
console.log(`Rent to the landlord: ${cases.filter((c) => c.rent).length}; to someone else: ${cases.filter((c) => !c.rent && !c.ignore).length}; must be ignored: ${cases.filter((c) => c.ignore).length}`);
fails.slice(0, 15).forEach((f) => console.log(`  FAIL #${f.n} [${f.kind}] ${f.why}\n       from ${f.from}: ${f.body}`));
console.log(`\n${passed} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
