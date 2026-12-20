/* Landlord Hub — legal records and documents: fingerprints, document templates, QR codes and PDFs.
   Nothing here touches the screen or the saved records, so it can all be tested (tests/docs.test.js).
   The screens are in app.js ("Documents"). What may be changed online is decided by firestore.rules. */
(function () {
  const LH = window.LH, { money, fmtFormal, fmtDate, parse, iso } = LH;

  /* ---------- Fingerprints (SHA-256) ----------
     A fingerprint is worked out from a record's contents: change one letter and it no longer matches.
     Written out here because the browser's own version can't be used while saving (it answers later). */
  const K = [], H0 = [];
  (function () {
    const frac = (x) => ((x - Math.floor(x)) * 4294967296) | 0;
    for (let n = 2; K.length < 64; n++) {
      let prime = true;
      for (let f = 2; f * f <= n; f++) if (n % f === 0) { prime = false; break; }
      if (prime) { if (H0.length < 8) H0.push(frac(Math.pow(n, 1 / 2))); K.push(frac(Math.pow(n, 1 / 3))); }
    }
  })();
  const utf8 = (s) => { const b = unescape(encodeURIComponent(String(s))), out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; };
  LH.sha256 = function (data) {
    const m = typeof data === 'string' ? utf8(data) : data, n = m.length, size = (((n + 8) >> 6) << 6) + 64, buf = new Uint8Array(size);
    buf.set(m); buf[n] = 0x80;
    const dv = new DataView(buf.buffer); dv.setUint32(size - 8, Math.floor(n / 536870912)); dv.setUint32(size - 4, (n << 3) >>> 0);
    const H = H0.slice(), w = new Int32Array(64), rot = (x, k) => (x >>> k) | (x << (32 - k));
    for (let o = 0; o < size; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0; });
    }
    return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  };
  // The same text for the same contents, whatever order the fields are in.
  const stable = (v) => (Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
    : JSON.stringify(v === undefined ? null : v));
  const pick = (o, keys) => { const out = {}; keys.forEach((k) => { if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = o[k]; }); return out; };

  // What each fingerprint covers. Never change these lists: fingerprints already made would stop matching.
  const SEALED = {
    payment: ['id', 'tenantId', 'amount', 'date', 'method', 'ref', 'receipt', 'by', 'byName', 'kind', 'corrects', 'replaces', 'reason', 'at'],
    notice: ['id', 'title', 'body', 'audience', 'date', 'at'],
    document: ['id', 'type', 'title', 'date', 'tenantId', 'tenancyId', 'from', 'to', 'body', 'parties', 'witness', 'mode', 'createdAt', 'replaces'],
  };
  LH.fingerprint = (kind, rec) => LH.sha256(kind + ':' + stable(pick(rec, SEALED[kind])));
  LH.shortPrint = (h) => String(h || '').slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ').toUpperCase();
  /* Seals every confirmed payment and every notice that has no fingerprint yet. The same record always gets
     the same fingerprint, so two of the landlord's phones never disagree. Returns true if it added any. */
  LH.sealRecords = function (state) {
    let added = false;
    (state.payments || []).forEach((p) => { if (p.status === 'confirmed' && !p.seal) { p.seal = LH.fingerprint('payment', p); added = true; } });
    (state.notices || []).forEach((n) => { if (!n.seal) { n.seal = LH.fingerprint('notice', n); added = true; } });
    return added;
  };
  // 'ok' | 'changed' | 'none' (not sealed yet)
  LH.checkSeal = (kind, rec) => (!rec.seal ? 'none' : rec.seal === LH.fingerprint(kind, rec) ? 'ok' : 'changed');

  /* ---------- Checking a receipt someone is holding ----------
     Finds a confirmed payment by its receipt number, or by the fingerprint printed on the receipt.
     Typing is forgiving: any case, spaces or dashes, "2026-42" for LH-2026-0042. */
  const receiptKey = (s) => {
    const parts = String(s || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map((x) => (/^\d+$/.test(x) ? String(Number(x)) : x));
    if (parts[0] !== 'LH') parts.unshift('LH');
    return parts.length > 1 ? parts.join('-') : '';
  };
  const printKey = (s) => String(s || '').toLowerCase().replace(/[\s\-–·]+/g, '');
  // A fingerprint is at least the 16 letters printed on a receipt, all 0–9 and A–F.
  LH.looksLikePrint = (s) => /^[0-9a-f]{16,64}$/.test(printKey(s));
  LH.printMatches = (p, s) => !!(p && p.seal && LH.looksLikePrint(s) && p.seal.startsWith(printKey(s)));
  // { payment, by: 'number' | 'fingerprint' } or null. Only confirmed payments have receipts.
  LH.findReceipt = function (state, q) {
    const pays = (state.payments || []).filter((p) => p.status === 'confirmed' && p.receipt);
    if (LH.looksLikePrint(q)) { const p = pays.find((x) => LH.printMatches(x, q)); if (p) return { payment: p, by: 'fingerprint' }; }
    const k = receiptKey(q); if (!k) return null;
    const p = pays.find((x) => receiptKey(x.receipt) === k);
    return p ? { payment: p, by: 'number' } : null;
  };

  /* ---------- Correcting a payment ----------
     The wrong payment stays as it was. A correcting entry takes its amount back off, and, if money really
     was paid, a new payment is recorded with the right details. One correction per payment. */
  LH.correctionOf = (state, id) => (state.payments || []).find((p) => p.kind === 'correction' && p.corrects === id) || null;
  LH.correctionFor = (p, reason, byName, at) => ({
    id: 'x-' + p.id, kind: 'correction', corrects: p.id, tenantId: p.tenantId, tenancyId: p.tenancyId || '', propertyId: p.propertyId || '',
    amount: -p.amount, date: p.date, method: p.method, ref: '', receipt: `${p.receipt}-C`, status: 'confirmed', by: 'landlord', byName, reason: String(reason).slice(0, 300), at,
  });

  /* ---------- Templates ----------
     Blocks a document is made of: { p: text } { h: heading } { kv: [{ k, v }] } { list: [text] }
     { table: { head, rows: [{ c: [cells] }], right: [columns lined up right] } }. (Rows are objects because
     the online database can't keep a list directly inside a list.)
     sign 'landlord' = only the landlord signs; 'both' = the tenant signs too, so it is printed and signed. */
  const LINE = '______________________________';
  const day = (s) => (s ? fmtFormal(parse(s)) : LINE);
  const plus = (c, n) => iso(LH.addDays(c.today, n));
  const plusMonths = (s, n) => { const d = parse(s); return iso(LH.dueOn(d.getFullYear(), d.getMonth() + n, d.getDate())); };
  const K0 = (v) => money(Number(v) || 0);
  const field = (k, label, type, def, o) => Object.assign({ k, label, type: type || 'text', def: def == null ? '' : def }, o || {});
  const kv = (rows) => ({ kv: rows.map(([k, v]) => ({ k, v: String(v) })) });
  const table = (head, rows, right) => ({ table: { head, rows: rows.map((c) => ({ c: c.map(String) })), right: right || [] } });
  const dear = (c) => ({ p: `Dear ${c.tenant},` });
  const bye = { p: 'Yours faithfully,' };
  const given = (text) => (String(text || '').trim() ? [{ p: String(text).trim() }] : []);
  const AREAS = ['Walls and paint', 'Floors', 'Ceiling', 'Doors, locks and keys', 'Windows and burglar bars', 'Kitchen and sink', 'Bathroom and toilet', 'Taps and plumbing', 'Lights, sockets and switches', 'Yard, gate and fence'];
  const inspection = (when) => ({
    sign: 'both', hint: 'Write what you see now, or leave a box empty to fill it in by hand on the printed copy.',
    fields: (c) => [field('date', 'Inspection date', 'date', iso(c.today)),
      ...AREAS.map((a, i) => field('a' + i, a, 'text', '', { opt: 1, ph: 'e.g. Good, no marks' })),
      field('keys', 'Number of keys', 'text', '', { opt: 1 }), field('meter', 'Electricity and water meter readings', 'text', '', { opt: 1 }), field('notes', 'Anything else', 'area', '', { opt: 1 })],
    build: (c, f) => [{ p: `The landlord and the tenant inspected ${c.place} on ${day(f.date)}, ${when}. The condition of the premises was as written below.` },
      table(['Part of the home', 'Condition'], AREAS.map((a, i) => [a, f['a' + i] || LINE])),
      kv([['Keys', f.keys || LINE], ['Meter readings', f.meter || LINE]]), { h: 'Other notes' }, { p: f.notes || LINE + LINE },
      { p: 'Both parties agree that this is a true record of the condition of the premises on that date.' }],
  });

  LH.DOC_GROUPS = [['in', 'Move-in'], ['during', 'During the tenancy'], ['out', 'Ending the tenancy']];
  LH.DOCS = [
    { id: 'agreement', group: 'in', name: 'Tenancy agreement', sign: 'both', hint: 'A general starting point. Have a lawyer check it before you rely on it.',
      fields: (c) => [field('start', 'Tenancy starts', 'date', c.since), field('months', 'Length in months', 'number', 12, { min: 1 }), field('rent', `Rent each ${c.per}`, 'money', c.rent, { min: 1 }), field('service', 'Service charge', 'money', c.service, { opt: 1 }),
        field('dueDay', 'Rent due day', 'number', c.dueDay, { min: 1, max: 31 }), field('deposit', 'Deposit', 'money', c.deposit, { opt: 1 }), field('notice', 'Notice to end the tenancy', 'text', 'one month'), field('extra', 'Other terms you agreed', 'area', '', { opt: 1 })],
      build: (c, f) => [{ p: 'This agreement is made between the landlord and the tenant named above.' },
        kv([['Premises', c.place], ['Starts', day(f.start)], ['Length', `${f.months} month${Number(f.months) === 1 ? '' : 's'}`], ['Rent', `${K0(f.rent)} each ${c.per}`],
          ...(Number(f.service) ? [['Service charge', `${K0(f.service)} each ${c.per}`]] : []), ['Rent due', `Day ${f.dueDay} of the ${c.per}`], ['Deposit', K0(f.deposit)]]),
        { h: 'The tenant agrees to' }, { list: ['pay the rent and any service charge in full on or before the due day;', 'keep the premises clean and in good condition, and report damage or faults promptly;', 'use the premises only for the purpose they were let for;', 'not sublet, alter or make additions to the premises without the landlord’s written consent;', 'allow the landlord to enter for repairs or inspection after reasonable notice.'] },
        { h: 'The landlord agrees to' }, { list: ['let the tenant live in or use the premises without unnecessary disturbance;', 'keep the structure, roof, plumbing and wiring in reasonable repair;', 'give a receipt for every payment;', 'return the deposit when the tenancy ends, less unpaid rent and the cost of damage beyond fair wear and tear.'] },
        { h: 'Ending the tenancy' }, { p: `Either party may end this tenancy by giving ${f.notice} of written notice, subject to the laws of Zambia.` },
        ...(String(f.extra || '').trim() ? [{ h: 'Other terms' }, { p: f.extra.trim() }] : []), { p: 'This agreement is governed by the laws of the Republic of Zambia.' }] },
    { id: 'movein', group: 'in', name: 'Move-in inspection checklist', ...inspection('when the tenant moved in') },
    { id: 'deposit', group: 'in', name: 'Deposit receipt', sign: 'landlord',
      fields: (c) => [field('amount', 'Deposit received', 'money', c.deposit || '', { min: 1 }), field('date', 'Date received', 'date', c.since),
        field('method', 'How it was paid', 'select', 'Cash', { options: ['Cash', 'MTN MoMo', 'Airtel Money', 'Zamtel Kwacha', 'Bank transfer'] }), field('ref', 'Transaction reference', 'text', '', { opt: 1 })],
      build: (c, f) => [{ p: `Received from ${c.tenant} the sum of ${K0(f.amount)} as a refundable deposit for ${c.place}.` },
        kv([['Amount', K0(f.amount)], ['Date received', day(f.date)], ['Paid by', f.method], ...(f.ref ? [['Reference', f.ref]] : [])]),
        { p: 'The deposit is held against unpaid rent and damage beyond fair wear and tear, and is not rent. The balance is to be returned when the tenancy ends.' }] },

    { id: 'receipt', group: 'during', name: 'Rent receipt', sign: 'landlord', needs: (c) => (c.payments.length ? '' : 'There is no payment to make a receipt for yet.'),
      fields: (c) => [field('pay', 'Which payment', 'select', c.payments[0] && c.payments[0].id, { options: c.payments.slice(0, 60).map((p) => [p.id, `${money(p.amount)} on ${fmtDate(parse(p.date))} (${p.receipt || p.method})`]) })],
      build: (c, f) => {
        const p = c.payments.find((x) => x.id === f.pay) || c.payments[0];
        return [{ p: `Received from ${c.tenant} the sum of ${money(p.amount)} towards rent for ${c.place}.` },
          kv([['Receipt number', p.receipt || '-'], ['Amount', money(p.amount)], ['Date paid', fmtFormal(parse(p.date))], ['Paid by', p.method], ...(p.ref ? [['Transaction reference', p.ref]] : []), ['On the date of this document', c.balanceText]])];
      } },
    { id: 'statement', group: 'during', name: 'Statement of account', sign: 'landlord',
      fields: (c) => [field('from', 'From', 'date', [plusMonths(iso(c.today), -6), c.since].sort().pop()), field('to', 'To', 'date', iso(c.today), { last: iso(c.today) })],
      check: (c, f) => (f.from > f.to ? 'The first date must be before the last one' : ''),
      build: (c, f) => {
        const bal = (n) => (n < 0 ? `${money(-n)} credit` : money(n)), rows = [];
        let run = 0, open = 0, end = 0;
        c.entries.forEach((e) => {
          run = Math.round((run + e.amount) * 100) / 100;
          if (e.date <= f.to) end = run;
          if (e.date < f.from) { open = run; return; }
          if (e.date > f.to) return;
          rows.push([fmtDate(parse(e.date)), e.label, e.kind === 'charge' ? money(e.amount) : '', e.kind === 'pay' ? money(-e.amount) : '', bal(run)]);
        });
        return [{ p: `Rent account of ${c.tenant} for ${c.place}, from ${day(f.from)} to ${day(f.to)}.` },
          table(['Date', 'Details', 'Charged', 'Paid', 'Balance'], [[fmtDate(parse(f.from)), 'Balance brought forward', '', '', bal(open)], ...rows], [2, 3, 4]),
          { p: end > 0 ? `Amount owed on ${day(f.to)}: ${money(end)}.` : end < 0 ? `The account was ${money(-end)} in credit on ${day(f.to)}.` : `Nothing was owed on ${day(f.to)}.` }];
      } },
    { id: 'reminder', group: 'during', name: 'Reminder letter', sign: 'landlord',
      fields: (c) => [field('amount', 'Amount to pay', 'money', Math.max(0, c.balance) || c.rent, { min: 1 }), field('by', 'Please pay by', 'date', plus(c, 7)), field('extra', 'Add a note', 'area', '', { opt: 1 })],
      build: (c, f) => [dear(c), { h: 'Rent reminder' }, { p: `This is a reminder that ${K0(f.amount)} is to be paid for ${c.place}. Kindly pay by ${day(f.by)} to ${c.payTo}.` }, ...given(f.extra),
        { p: 'If you have already paid, please disregard this letter and share your proof of payment.' }, bye] },
    { id: 'demand', group: 'during', name: 'Formal demand letter for arrears', sign: 'landlord',
      fields: (c) => [field('amount', 'Rent owed', 'money', Math.max(0, c.overdue) || '', { min: 1 }), field('since', 'Owed since', 'date', c.owedSince), field('by', 'Pay by', 'date', plus(c, 14)), field('extra', 'Add a note', 'area', '', { opt: 1 })],
      build: (c, f) => [dear(c), { h: 'Formal demand for rent arrears' }, { p: `According to our records, rent of ${K0(f.amount)} for ${c.place} has been outstanding since ${day(f.since)}.` },
        { p: `We formally demand payment of the full amount by ${day(f.by)}, to ${c.payTo}.` },
        { p: 'If the amount is not paid, or a payment plan agreed in writing, by that date, we may take the matter to mediation or to court without further notice.' }, ...given(f.extra), bye] },
    { id: 'plan', group: 'during', name: 'Payment plan agreement', sign: 'both',
      fields: (c) => [field('amount', 'Total owed', 'money', Math.max(0, c.balance) || '', { min: 1 }), field('parts', 'Number of payments', 'number', 3, { min: 1, max: 24 }), field('first', 'First payment on', 'date', plus(c, 14)),
        field('gap', 'Then pay', 'select', 'month', { options: [['month', 'Every month'], ['2weeks', 'Every two weeks'], ['week', 'Every week']] })],
      build: (c, f) => {
        const n = Math.max(1, Math.min(24, Math.round(Number(f.parts)))), ngwee = Math.round(Number(f.amount) * 100), each = Math.floor(ngwee / n), rows = [];
        for (let i = 0; i < n; i++) {
          const when = f.gap === 'month' ? plusMonths(f.first, i) : iso(LH.addDays(parse(f.first), i * (f.gap === 'week' ? 7 : 14)));
          rows.push([i + 1, day(when), money((i === n - 1 ? ngwee - each * (n - 1) : each) / 100)]);
        }
        return [{ p: `The tenant agrees that ${K0(f.amount)} is owed in rent for ${c.place} and will pay it as follows.` }, table(['Payment', 'Due on', 'Amount'], rows, [2]),
          { p: 'These payments are in addition to the normal rent, which stays due on its usual day.' },
          { p: 'While the payments are made on time, the landlord will not take further action for this debt. If a payment is missed, the full amount still owed becomes due at once.' }];
      } },
    { id: 'increase', group: 'during', name: 'Rent increase notice', sign: 'landlord', hint: 'Check the notice period in your agreement and the law before choosing the date. This letter does not change the rent in the app: do that under Properties.',
      fields: (c) => [field('old', 'Rent now', 'money', c.rent), field('rent', 'New rent', 'money', '', { min: 1 }), field('from', 'Starts on', 'date', plusMonths(iso(c.today).slice(0, 8) + '01', 3)), field('extra', 'Reason', 'area', '', { opt: 1 })],
      build: (c, f) => [dear(c), { h: 'Notice of rent increase' }, { p: `The rent for ${c.place} will change from ${K0(f.old)} to ${K0(f.rent)} each ${c.per}, with effect from ${day(f.from)}.` }, ...given(f.extra),
        { p: `All other terms of your tenancy stay the same. For any questions, please call ${c.phone}.` }, bye] },
    { id: 'entry', group: 'during', name: 'Notice of entry', sign: 'landlord',
      fields: (c) => [field('date', 'Date of the visit', 'date', plus(c, 3)), field('time', 'Time', 'text', '10:00 to 12:00'), field('why', 'Reason', 'select', 'Inspection', { options: ['Inspection', 'Repairs', 'Repairs and inspection'] }), field('extra', 'What will be done', 'area', '', { opt: 1 })],
      build: (c, f) => [dear(c), { h: 'Notice of entry' }, { p: `We need to enter ${c.place} on ${day(f.date)}, ${f.time}, for ${f.why.toLowerCase()}.` }, ...given(f.extra), { p: `If this time does not suit you, please call ${c.phone} to agree another one.` }, bye] },
    { id: 'general', group: 'during', name: 'General notice', sign: 'landlord',
      fields: () => [field('subject', 'Subject', 'text', ''), field('text', 'Message', 'area', '')],
      build: (c, f) => [dear(c), { h: f.subject }, { p: f.text }, bye] },

    { id: 'vacate', group: 'out', name: 'Notice to vacate', sign: 'landlord', hint: 'The law and your agreement set how much notice you must give. Get advice before sending this.',
      fields: (c) => [field('by', 'Move out on or before', 'date', plusMonths(iso(c.today), 1)), field('why', 'Reason', 'area', '')],
      build: (c, f) => [dear(c), { h: 'Notice to vacate' }, { p: `This letter is formal notice that you are required to vacate ${c.place} on or before ${day(f.by)}.` }, { p: `Reason: ${f.why}` },
        { p: `Rent stays due until you move out. Please call ${c.phone} to arrange a move-out inspection, so that your deposit can be settled.` }, bye] },
    { id: 'leaving', group: 'out', name: 'Tenant’s notice of intention to leave', sign: 'both', hint: 'Written in the tenant’s words, for the tenant to sign. You sign that you received it.',
      fields: (c) => [field('by', 'Moving out on', 'date', plusMonths(iso(c.today), 1)), field('why', 'Reason', 'area', '', { opt: 1 })],
      build: (c, f) => [{ p: `Dear ${c.landlord},` }, { h: 'Notice of intention to leave' }, { p: `I, ${c.tenant}, give notice that I will leave ${c.place} on ${day(f.by)}.` }, ...given(f.why),
        { p: 'I will pay the rent due up to the end of my tenancy, return all keys and attend a move-out inspection.' }, { p: 'The landlord signs below to confirm receiving this notice.' }] },
    { id: 'moveout', group: 'out', name: 'Move-out inspection checklist', ...inspection('when the tenant moved out') },
    { id: 'refund', group: 'out', name: 'Deposit refund statement', sign: 'landlord',
      fields: (c) => [field('deposit', 'Deposit held', 'money', c.deposit), field('rent', 'Less unpaid rent', 'money', Math.max(0, c.balance), { opt: 1 }), field('damage', 'Less repairs', 'money', '', { opt: 1 }),
        field('what', 'What the repairs were', 'text', '', { opt: 1 }), field('date', 'Refund date', 'date', iso(c.today))],
      build: (c, f) => {
        const left = Math.round((Number(f.deposit) - (Number(f.rent) || 0) - (Number(f.damage) || 0)) * 100) / 100;
        return [{ p: `Settlement of the deposit paid by ${c.tenant} for ${c.place}.` },
          table(['Details', 'Amount'], [['Deposit held', K0(f.deposit)], ['Less unpaid rent', K0(f.rent)], [`Less repairs${f.what ? ': ' + f.what : ''}`, K0(f.damage)], [left >= 0 ? 'Refund to the tenant' : 'Still owed by the tenant', money(Math.abs(left))]], [1]),
          { p: left > 0 ? `${money(left)} is to be refunded on ${day(f.date)}.` : left === 0 ? 'There is nothing left to refund.' : `The deductions are more than the deposit. The tenant still owes ${money(-left)}.` }];
      } },
    { id: 'clearance', group: 'out', name: 'Clearance letter', sign: 'landlord', needs: (c) => (c.balance > 0 ? `${c.tenant} still owes ${money(c.balance)}. A clearance letter says nothing is owed, so settle the account first.` : ''),
      fields: (c) => [field('left', 'Date they moved out', 'date', c.ended || iso(c.today))],
      build: (c, f) => [{ p: 'To whom it may concern,' }, { h: 'Clearance letter' }, { p: `${c.tenant} rented ${c.place} from ${day(c.since)} to ${day(f.left)}.` }, { p: 'All rent has been paid, the keys have been returned, and nothing is owed to the landlord.' }, bye] },
    { id: 'reference', group: 'out', name: 'Tenant reference letter', sign: 'landlord',
      fields: () => [field('text', 'Your own words about them', 'area', '', { opt: 1, ph: 'e.g. Quiet, and looked after the flat well' })],
      build: (c, f) => [{ p: 'To whom it may concern,' }, { h: `Reference for ${c.tenant}` }, { p: `${c.tenant} ${c.ended ? `rented ${c.place} from ${day(c.since)} to ${day(c.ended)}` : `has rented ${c.place} since ${day(c.since)}`}.` },
        ...(c.record && c.record.total ? [{ p: `Rent was paid on time for ${c.record.onTime} of ${c.record.total} ${c.record.word}${c.record.total === 1 ? '' : 's'}, according to the records kept in Landlord Hub.` }] : []),
        { p: c.balanceText }, ...given(f.text), { p: `For any questions, please call ${c.phone}.` }, bye] },
  ];
  LH.docType = (id) => LH.DOCS.find((d) => d.id === id) || null;

  // Everything a template may need about one tenant, from the landlord's records.
  LH.docContext = function (state, t, today) {
    const a = LH.account(state, t, today), u = a.unit, L0 = state.landlord, tn = LH.currentTenancy(state, t) || {};
    const prop = (state.properties || []).find((p) => p.id === (u.propertyId || tn.propertyId)) || { name: '', area: '' }, now = LH.rateAt(u, today);
    const entries = a.periods.map((p) => ({ date: iso(p.due), label: `Rent, ${p.label}`, amount: p.amount, kind: 'charge' }))
      .concat(a.payments.map((p) => ({ date: p.date, label: p.kind === 'correction' ? `Correction of ${String(p.receipt).replace(/-C$/, '')}` : `${p.method}${p.receipt ? ', ' + p.receipt : ''}`, amount: -p.amount, kind: 'pay' })))
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.kind === y.kind ? 0 : x.kind === 'charge' ? -1 : 1));
    const owed = a.periods.find((p) => p.state !== 'paid');
    return {
      today, landlord: L0.name, phone: LH.prettyPhone(L0.phone), payTo: LH.prettyPhone(L0.payout || L0.phone), tenant: t.name, place: [u.label, prop.name, prop.area].filter(Boolean).join(', '),
      per: u.period === 'term' ? 'term' : 'month', rent: now.rent, service: now.service || 0, dueDay: tn.dueDay || t.dueDay, deposit: tn.deposit || t.deposit || 0, since: tn.moveIn || t.since, ended: tn.moveOut || '',
      balance: a.balance, overdue: a.overdue, owedSince: owed ? iso(owed.due) : iso(today), entries, payments: LH.standing(a.payments).slice().reverse(), record: LH.rentRecord(state, t, today),
      balanceText: a.balance > 0 ? `${money(a.balance)} is owed on the account.` : a.balance < 0 ? `The account is ${money(-a.balance)} in credit.` : 'Nothing is owed on the account.',
    };
  };
  // What is wrong with the answers, in words for the landlord, or ''.
  LH.docProblem = function (type, c, f) {
    for (const x of type.fields(c)) {
      const v = String(f[x.k] == null ? '' : f[x.k]).trim();
      if (!v) { if (!x.opt) return `Fill in “${x.label}”`; continue; }
      if (x.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `Check the date in “${x.label}”`;
      if (x.type === 'money' || x.type === 'number') { const n = Number(v); if (!isFinite(n) || n < (x.min || 0) || n > (x.max || 99999999)) return `Check “${x.label}”`; }
    }
    return type.check ? type.check(c, f) : '';
  };
  // An id people can read out from paper: no 0/O or 1/I.
  LH.docId = function (year) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(6); crypto.getRandomValues(b);
    return `LHD-${year}-${Array.from(b, (x) => A[x % 32]).join('')}`;
  };
  // o: { id, type, fields, tenant, mode: 'otp' | 'print', witness, replaces, at, today,
  //      title and body when the landlord changed the wording (otherwise it is written from the fields) }
  LH.makeDocument = function (state, o) {
    const type = LH.docType(o.type), t = o.tenant, c = LH.docContext(state, t, o.today || LH.today()), L0 = state.landlord, tn = LH.currentTenancy(state, t) || {};
    const d = {
      id: o.id, type: type.id, title: o.title || type.name, date: iso(c.today), tenantId: t.id, tenancyId: t.tenancyId || tn.id || '', propertyId: tn.propertyId || '',
      from: { name: L0.name, business: L0.business || '', phone: LH.prettyPhone(L0.phone) }, to: { name: t.name, phone: LH.prettyPhone(t.phone), place: c.place },
      body: JSON.parse(JSON.stringify(o.body || type.build(c, o.fields))), parties: type.sign === 'both' ? ['landlord', 'tenant'] : ['landlord'],
      witness: o.witness && o.witness.name ? o.witness : null, mode: o.mode, createdAt: o.at || Date.now(), status: 'awaiting',
    };
    if (o.replaces) d.replaces = o.replaces;
    d.hash = LH.fingerprint('document', d);
    return d;
  };
  // Wording the landlord typed, made tidy: empty parts are left out.
  LH.cleanBody = function (body) {
    const s = (x, n) => String(x == null ? '' : x).replace(/\r\n?/g, '\n').trim().slice(0, n);
    return (body || []).map((b) => {
      if (b.p != null) return { p: s(b.p, 4000) };
      if (b.h != null) return { h: s(b.h, 200) };
      if (b.list) return { list: b.list.map((x) => s(x, 1000)).filter(Boolean) };
      if (b.kv) return { kv: b.kv.map((x) => ({ k: s(x.k, 100), v: s(x.v, 500) })).filter((x) => x.k || x.v) };
      return { table: { head: b.table.head, right: b.table.right || [], rows: b.table.rows.map((x) => ({ c: x.c.map((v) => s(v, 500)) })).filter((x) => x.c.some(Boolean)) } };
    }).filter((b) => b.p || b.h || (b.list && b.list.length) || (b.kv && b.kv.length) || (b.table && b.table.rows.length));
  };
  LH.checkDocument = (d) => d.hash === LH.fingerprint('document', d);
  // The signature's own fingerprint: ties who signed, when and how to exactly this document (and its scanned pages).
  LH.signaturePrint = (d, s) => LH.sha256('signature:' + stable({ doc: d.hash, how: s.how, by: s.by, phone: s.phone || '', at: s.at, demo: !!s.demo, files: (s.files || []).map((x) => x.hash) }));
  LH.checkSignature = (d) => !!d.signed && d.signed.hash === LH.signaturePrint(d, d.signed);
  LH.docQr = (d) => `LHDOC:${d.id}:${d.hash.slice(0, 12)}`;
  // Which document a scanned code belongs to: { id, print }, or null if it isn't one of ours.
  LH.readDocQr = (s) => { const m = /^LHDOC:(LHD-\d{4}-[A-Z0-9]{6}):([0-9a-f]{12})$/.exec(String(s || '').trim()); return m ? { id: m[1], print: m[2] } : null; };
  LH.stampTime = (ms) => { const d = new Date(ms), two = (n) => String(n).padStart(2, '0'); return `${fmtFormal(d)} at ${two(d.getHours())}:${two(d.getMinutes())}`; };

  /* ---------- QR codes (up to about 100 letters, medium error correction) ---------- */
  LH.qr = function (text) {
    const data = utf8(text), ECC = [0, 10, 16, 26, 18, 24, 16], BLOCKS = [0, 1, 1, 1, 2, 2, 4], TOTAL = [0, 26, 44, 70, 100, 134, 172];
    let v = 1;
    while (v <= 6 && data.length + 2 > TOTAL[v] - ECC[v] * BLOCKS[v]) v++;
    if (v > 6) throw new Error('Too long for a QR code');
    const cap = TOTAL[v] - ECC[v] * BLOCKS[v], bits = [], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >>> i) & 1); };
    put(4, 4); put(data.length, 8); data.forEach((b) => put(b, 8)); put(0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const cw = [];
    for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let p = 0xec; cw.length < cap; p ^= 0xec ^ 0x11) cw.push(p);
    // Error correction (Reed–Solomon)
    const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
    const deg = ECC[v], gen = new Array(deg).fill(0); gen[deg - 1] = 1;
    for (let i = 0, root = 1; i < deg; i++) { for (let j = 0; j < deg; j++) { gen[j] = mul(gen[j], root); if (j + 1 < deg) gen[j] ^= gen[j + 1]; } root = mul(root, 2); }
    const nb = BLOCKS[v], len = cap / nb, blocks = [];
    for (let b = 0; b < nb; b++) {
      const part = cw.slice(b * len, (b + 1) * len), rem = new Array(deg).fill(0);
      part.forEach((x) => { const k = x ^ rem.shift(); rem.push(0); gen.forEach((g, i) => { rem[i] ^= mul(g, k); }); });
      blocks.push({ part, rem });
    }
    const all = [];
    for (let i = 0; i < len; i++) blocks.forEach((b) => all.push(b.part[i]));
    for (let i = 0; i < deg; i++) blocks.forEach((b) => all.push(b.rem[i]));
    // Drawing
    const n = 17 + 4 * v, m = Array.from({ length: n }, () => new Array(n).fill(false)), fixed = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = !!on; fixed[y][x] = true; } };
    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [n - 4, 3], [3, n - 4]].forEach(([cx, cy]) => {
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
    });
    if (v > 1) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(n - 7 + x, n - 7 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    // Says "medium error correction, pattern 0".
    let r = 0; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const f = r ^ 0x5412, bit = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, 1);
    let k = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let s = 0; s < n; s++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - s : s;
        if (!fixed[y][x] && k < all.length * 8) { m[y][x] = ((all[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k++; }
      }
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && (x + y) % 2 === 0) m[y][x] = !m[y][x]; // pattern 0
    return m;
  };

  /* ---------- PDF ----------
     A small writer for A4 pages of text, tables, lines and the QR code, in the Helvetica every PDF reader has. */
  const W1 = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const W2 = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  const WIN = { '–': 150, '—': 151, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '…': 133, '−': 45, '\t': 32, ' ': 32 };
  const codes = (s) => Array.from(String(s), (c) => { const n = c.codePointAt(0); return WIN[c] || ((n >= 32 && n < 127) || (n > 160 && n < 256) ? n : 63); });
  const width = (s, size, bold) => codes(s).reduce((t, c) => t + (c < 127 ? (bold ? W2 : W1)[c - 32] : c === 151 || c === 133 ? 1000 : c === 145 || c === 146 ? 278 : 556), 0) * size / 1000;
  function wrap(text, size, bold, max) {
    const out = [];
    String(text).split('\n').forEach((para) => {
      let line = '';
      para.split(/\s+/).forEach((word) => {
        while (width(word, size, bold) > max) { // a word longer than the line is cut
          let n = word.length - 1; while (n > 1 && width(word.slice(0, n), size, bold) > max) n--;
          if (line) { out.push(line); line = ''; }
          out.push(word.slice(0, n)); word = word.slice(n);
        }
        const next = line ? line + ' ' + word : word;
        if (line && width(next, size, bold) > max) { out.push(line); line = word; } else line = next;
      });
      out.push(line);
    });
    return out;
  }
  const num = (x) => String(Math.round(x * 100) / 100);
  const literal = (s) => codes(s).map((c) => (c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c))).join('');

  LH.documentPdf = function (d) {
    const PW = 595, PH = 842, LM = 56, CW = PW - LM * 2, BOTTOM = 118, pages = [];
    const WINE = '0.604 0.173 0.282', GREY = '0.36 0.34 0.35', INK = '0.11 0.1 0.11';
    let ops, y;
    const text = (s, x, yy, size, bold, color) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color || INK} rg ${num(x)} ${num(yy)} Td (${literal(s)}) Tj ET`);
    const rule = (x1, yy, x2, w, color) => ops.push(`${color || '0.85 0.82 0.83'} RG ${w || 0.7} w ${num(x1)} ${num(yy)} m ${num(x2)} ${num(yy)} l S`);
    const page = () => { ops = []; pages.push(ops); y = PH - 56; };
    const room = (h) => { if (y - h < BOTTOM) page(); };
    const para = (s, o) => {
      const { size = 10.5, bold, color, left = 0, after = 7 } = o || {}, lh = size * 1.45;
      wrap(s, size, bold, CW - left).forEach((l) => { room(lh); y -= lh; text(l, LM + left, y, size, bold, color); });
      y -= after;
    };
    const cells = (row, widths, right, bold, size) => {
      const lh = size * 1.35, lines = row.map((v, i) => wrap(v, size, bold, widths[i] - 8)), h = Math.max(...lines.map((l) => l.length)) * lh + 8;
      room(h);
      let x = LM;
      lines.forEach((ls, i) => {
        ls.forEach((l, j) => text(l, right.includes(i) ? x + widths[i] - 4 - width(l, size, bold) : x + 4, y - 1 - lh * (j + 1), size, bold, bold ? GREY : null));
        x += widths[i];
      });
      y -= h; rule(LM, y, LM + CW);
    };
    const SHARE = { 5: [0.16, 0.34, 0.15, 0.15, 0.2], 3: [0.2, 0.45, 0.35], 2: [0.5, 0.5] };

    page();
    ops.push(`${WINE} rg 0 ${PH - 8} ${PW} 8 re f`);
    para(d.from.business || d.from.name, { size: 15, bold: true, color: WINE, after: 0 });
    para([d.from.business ? d.from.name : '', d.from.phone].filter(Boolean).join('  ·  '), { size: 9.5, color: GREY, after: 8 });
    rule(LM, y, LM + CW, 1.2, WINE); y -= 8;
    para(d.title, { size: 17, bold: true, after: 2 });
    para(`${fmtFormal(parse(d.date))}  ·  Document ${d.id}`, { size: 9.5, color: GREY, after: 8 });
    para(`${d.type === 'leaving' ? 'From' : d.parties.length > 1 ? 'Tenant' : 'To'}: ${d.to.name}, ${d.to.phone}`, { after: 0 });
    para(d.to.place, { after: 10 });
    d.body.forEach((b) => {
      if (b.p != null) para(b.p);
      else if (b.h != null) { room(44); y -= 4; para(b.h, { size: 12, bold: true, after: 4 }); }
      else if (b.list) { b.list.forEach((s) => { room(16); text('•', LM + 3, y - 15.2, 10.5); para(s, { left: 14, after: 2 }); }); y -= 5; }
      else if (b.kv) { b.kv.forEach((r) => cells([r.k, r.v], [CW * 0.38, CW * 0.62], [], false, 10)); y -= 10; }
      else if (b.table) {
        const w = (SHARE[b.table.head.length] || b.table.head.map(() => 1 / b.table.head.length)).map((x) => x * CW);
        cells(b.table.head, w, b.table.right, true, 9); b.table.rows.forEach((r) => cells(r.c, w, b.table.right, false, 9.5)); y -= 10;
      }
    });

    // Signatures
    const s = d.signed;
    if (d.mode === 'otp') {
      room(100); y -= 8; const top = y;
      para(s ? `Signed electronically by ${s.by}` : 'Not signed yet', { size: 11.5, bold: true, after: 2, color: s ? null : GREY });
      if (s) {
        para(`${LH.stampTime(s.at)}, with a one-time code sent to ${s.phone} and the app PIN.`, { size: 9.5, after: 2 });
        para(`Signature fingerprint: ${s.hash}`, { size: 7.5, color: GREY, after: 2 });
        if (s.demo) para('SAMPLE: signed in the demo with a practice code. Not a real signature.', { size: 9.5, bold: true, color: '0.76 0.25 0.05', after: 2 });
      }
      ops.push(`${WINE} RG 1.4 w ${LM - 10} ${num(y)} m ${LM - 10} ${num(top)} l S`);
    } else {
      const who = [['Landlord', d.from.name]];
      if (d.parties.includes('tenant')) who.push(['Tenant', d.to.name]);
      if (d.witness) who.push(['Witness', d.witness.name, [d.witness.phone, d.witness.address].filter(Boolean).join(', ')]);
      room(110); y -= 4; para('Signatures', { size: 12, bold: true, after: 0 }); para(`For ${d.title.toLowerCase()} ${d.id}, dated ${fmtFormal(parse(d.date))}.`, { size: 9.5, color: GREY, after: 0 });
      who.forEach(([role, name, more]) => {
        room(more ? 78 : 66);
        y -= 44; rule(LM, y, LM + 290, 0.9, '0.2 0.2 0.2'); rule(LM + 320, y, LM + CW, 0.9, '0.2 0.2 0.2');
        y -= 12; text(wrap(`${role}: ${name}`, 9.5, true, 290)[0], LM, y, 9.5, true); text('Date', LM + 320, y, 9.5, false, GREY);
        if (more) { y -= 12; text(wrap(more, 9, false, CW)[0], LM, y, 9, false, GREY); }
      });
    }

    // On every page: the QR code, the document's id and its fingerprint, so a scan can always be matched.
    const code = LH.qr(LH.docQr(d)), q = 62, cell = q / code.length, qx = PW - LM - q, qy = 36;
    pages.forEach((p, i) => {
      ops = p; rule(LM, 106, LM + CW);
      const squares = [];
      code.forEach((row, r) => row.forEach((on, c) => { if (on) squares.push(`${(qx + c * cell).toFixed(3)} ${(qy + (code.length - 1 - r) * cell).toFixed(3)} ${(cell + 0.02).toFixed(3)} ${(cell + 0.02).toFixed(3)} re`); }));
      ops.push(`0 0 0 rg ${squares.join(' ')} f`);
      text(`Document ${d.id}`, LM, 86, 10, true);
      text(`Page ${i + 1} of ${pages.length}  ·  Made with Landlord Hub on ${LH.stampTime(d.createdAt)}`, LM, 72, 8.5, false, GREY);
      text('Fingerprint (SHA-256) of this document:', LM, 56, 7.5, false, GREY); text(d.hash, LM, 46, 7.5, false, GREY);
    });

    // The file itself
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
    pages.forEach((p, i) => {
      const body = p.join('\n');
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    });
    let out = '%PDF-1.4\n'; const at = [];
    objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  };
})();
