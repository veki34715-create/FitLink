export const site = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['styles.css', 'text/css; charset=utf-8'],
  ['app.mjs', 'text/javascript; charset=utf-8'],
  ['engine.mjs', 'text/javascript; charset=utf-8'],
  ['icon.svg', 'image/svg+xml'],
]);

export const root = new URL('../', import.meta.url);
