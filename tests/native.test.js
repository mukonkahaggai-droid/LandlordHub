/* The Android app's link to the phone, with the real files from www/ and Android's own bridge script, loaded in the
   same order as in the app. Run: npm run test:native */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const order = [...read('www', 'index.html').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);

function start(files) {
  const asked = [], w = { location: { href: 'https://localhost/', host: 'localhost', protocol: 'https:' }, addEventListener() {}, setTimeout, clearTimeout, console, document: { addEventListener() {}, cookie: '' }, navigator: { userAgent: 'Android' }, Promise, URL, prompt() {} };
  w.window = w; w.self = w; w.XMLHttpRequest = function () {}; w.fetch = () => {}; w.Document = w.HTMLDocument = function () {}; w.XMLHttpRequest.prototype.open = w.XMLHttpRequest.prototype.send = () => {}; Object.defineProperty(w.Document.prototype, 'cookie', { configurable: true, get: () => '', set() {} });
  w.androidBridge = { postMessage(s) { const c = JSON.parse(s); asked.push(c); setTimeout(() => w.androidBridge.onmessage && w.androidBridge.onmessage({ data: JSON.stringify(answer(c)) })); } };
  const answer = (c) => ({ callbackId: c.callbackId, pluginId: c.pluginId, methodName: c.methodName, success: true, save: false,
    data: { inboxStatus: { state: 'granted' }, findPayments: { messages: [{ from: '115', body: 'x', date: 1 }], total: 9, newest: { from: '115', date: 1 } } }[c.methodName] || {} });
  const ctx = vm.createContext(w);
  vm.runInContext('window.Capacitor = { DEBUG: true, isLoggingEnabled: false, Plugins: {} };', ctx);
  vm.runInContext(read('node_modules', '@capacitor', 'android', 'capacitor', 'src', 'main', 'assets', 'native-bridge.js'), ctx);
  const java = read('android', 'app', 'src', 'main', 'java', 'com', 'voltatech', 'landlordhub', 'SmsReaderPlugin.java');
  const methods = [...java.matchAll(/@PluginMethod\s+public void (\w+)/g)].map((m) => ({ name: m[1], rtype: 'promise' }));
  w.Capacitor.PluginHeaders = [{ name: 'SmsReader', methods: [...methods, { name: 'addListener' }, { name: 'removeListener' }] }];
  files.forEach((f) => vm.runInContext(read('www', f), ctx, { filename: f }));
  return { w, asked };
}
(async () => {
  assert.ok(order.indexOf('capacitor.js') >= 0 && order.indexOf('capacitor.js') < order.indexOf('native.js'), 'capacitor.js loads before native.js');
  const { w, asked } = start(order.slice(0, order.indexOf('native.js') + 1));
  assert.ok(w.LHNative && w.LHNative.inbox && w.LHNative.notify && w.LHNative.voice, 'the app can reach the phone');
  console.log('ok  the app can reach the phone');
  assert.strictEqual(await w.LHNative.inbox.state(), 'granted');
  const m = await w.LHNative.inbox.find(5, 10);
  assert.strictEqual(m.length, 1); assert.strictEqual(m.total, 9); assert.strictEqual(m.newest.from, '115');
  const c = asked.find((x) => x.methodName === 'findPayments'); assert.strictEqual(c.pluginId, 'SmsReader'); assert.strictEqual(c.options.from, 5); assert.strictEqual(c.options.to, 10);
  console.log('ok  Check asks the phone for messages and gets them back');
  assert.throws(() => start(['native.js']), /registerPlugin is not a function/);
  console.log('ok  without capacitor.js it fails (the fault in the app before 16 Dec 2026)');
})().catch((e) => { console.error(e); process.exit(1); });
