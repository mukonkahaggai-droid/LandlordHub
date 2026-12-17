// Copies the web app into www/ for the Android app (Capacitor). The web version keeps running
// from the project folder as before; www/ is only what goes inside the phone app.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'www');
const files = ['index.html', 'theme.js', 'styles.css', 'core.js', 'docs.js', 'app.js', 'native.js', 'firebase-config.js', 'cloud.js', 'sync.js', 'manifest.webmanifest'];
const dirs = ['icons', 'vendor'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of files) fs.copyFileSync(path.join(root, f), path.join(out, f));
for (const d of dirs) fs.cpSync(path.join(root, d), path.join(out, d), { recursive: true });
// The phone's own features (SMS, notifications, voice) are reached through Capacitor's registerPlugin, which is in
// this file and not in what Android puts into the page by itself. It must load before native.js.
fs.copyFileSync(path.join(root, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js'), path.join(out, 'capacitor.js'));
const page = path.join(out, 'index.html'), html = fs.readFileSync(page, 'utf8'), tag = '<script src="native.js"></script>';
if (html.split(tag).length !== 2) throw new Error('index.html must load native.js exactly once');
// On older phones Capacitor puts its bridge into the page as a script written inside it, which the website's rule would block.
const rule = "script-src 'self'";
if (html.split(rule).length !== 2) throw new Error('index.html must have one script-src rule');
fs.writeFileSync(page, html.replace(rule, `${rule} 'unsafe-inline'`).replace(tag, `<script src="capacitor.js"></script>\n  ${tag}`));
// No service worker inside the phone app: the files are already on the phone.
console.log(`Copied ${files.length} files and ${dirs.length} folder into www/`);
