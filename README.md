# Landlord Hub

Rent management for Zambian landlords and their caretakers. Mobile-first PWA, light on data, works offline.

**Live:** https://mukonkahaggai-droid.github.io/LandlordHub/

## Run it

```bash
node server.js
```

Then open http://localhost:5173. On the sign-in screen, pick **Landlord** or **Caretaker** to explore with sample data, or enter any Zambian number and any 6-digit code.

No build step and no dependencies: plain HTML, CSS and JavaScript.

## Android app

The Android version reads the "money received" pop-ups from MTN MoMo, Airtel Money and Zamtel and takes each payment off the matching tenant's rent by itself. When the landlord taps **Check** on a payment a tenant reported, it finds the matching SMS and shows it in the app (asks for SMS permission the first time). See [ANDROID.md](ANDROID.md) to build and install it.

## What's in this prototype

**Landlord**
- Dashboard: expected / received / outstanding / overdue, collection progress, 6-month chart
- Payments tenants reported (e.g. Zamtel) waiting for confirmation
- Needs attention: late tenants with one-tap WhatsApp/SMS reminders
- Tenants: search, filters, full ledger per tenant, record payment (cash, MoMo, Airtel, Zamtel, bank), partial and advance rent
- Properties and units, including boarding houses billed per bed per term, service charges (water, ZESCO, security)
- Notices with templates: water/power, rent increase, late payment, notice to vacate
- Documents: 17 templates filled in from the records, signed with an SMS code and the app PIN, or printed, signed by hand and photographed (with an optional witness)
- Locked records: payments and notices are fingerprinted; mistakes are fixed with a correcting entry. Proof of delivery for notices and documents
- Check a receipt (Payments): find a receipt by its number or fingerprint, compare the fingerprint on the paper, and open it
- Repairs, caretakers (limited permissions), automatic reminder schedule, activity log
- Reports: income by month and property, ZRA rental income estimate, CSV export, weekly WhatsApp summary
- Account & privacy: payout wallet, export or delete data. No NRC, passport or TPIN is ever asked for or stored

**Tenants** don't sign in to the app. They get reminders, notices and receipts by WhatsApp or SMS, and their pay link (no sign-in) to tell the landlord they've paid. The landlord writes down repairs they report.

**Caretaker**: record cash payments with instant receipts, see balances for assigned properties only.

## Files

| File | What it does |
|---|---|
| `core.js` | Dates, money, phone network detection, ledger maths, reminder text, sample data |
| `docs.js` | Fingerprints, corrections, document templates, the PDF writer and QR code |
| `app.js` | Screens for each role, sheets, actions, routing |
| `styles.css` | Design system: one accent colour, neutral greys, status colours only for meaning |
| `sw.js` | Offline caching of the app shell |
| `cloud.js` | Sign-in with a phone number and SMS code (Firebase) |
| `sync.js` | Keeps a landlord's records in step between their devices (Firebase Firestore) |
| `server.js` | Tiny local preview server |

## Not real yet (needs a backend)

- Records are kept on each device and, for a landlord signed in with their phone number who turns it on (More → Your records online), synced through Firebase so all their devices show the same records. Caretakers using their own phones come in Phase 4
- Sign-in with a phone number and SMS code uses Firebase (project `landlord-hub-volta`, Zambian numbers only, a test number for development). The PIN and fingerprint step is still simulated, and records still live on each device until they move online
- MTN MoMo / Airtel Money payments are simulated; the real flow needs the Collections API and Airtel Open API with callbacks
- WhatsApp/SMS reminders open WhatsApp or the SMS app with the message filled in; automatic sending needs WhatsApp Business API and an SMS gateway
- The privacy notice and the ZRA tax estimate are drafts to be checked by a lawyer and ZRA respectively
