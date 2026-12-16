/* Light by default; Dark, or Same as phone, when chosen in Settings. Runs before the page draws, so it never flashes. */
try {
  var t = localStorage.getItem('landlordhub.theme');
  if (t === 'dark' || (t === 'system' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.setAttribute('data-theme', 'dark');
} catch (e) {}
