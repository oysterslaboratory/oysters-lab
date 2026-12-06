// Runs a page function from api/ locally, from the repo root:
//   node tests/render-menu.mjs <host> [--fail] [--fn menu-page] [--query "lang=ro"]
// Prints "<status> <cache-control>" on the first line, then the HTML. --fail makes every fetch reject (R2 outage).
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const { default: handler } = await import(`../api/${arg('--fn') || 'menu-page'}.js`);

if (process.argv.includes('--fail')) globalThis.fetch = () => Promise.reject(new Error('simulated R2 outage'));
console.error = () => {};  // the handler logs the fallback reason; keep stdout/stderr clean
const headers = {};
const res = {
  setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
  status(code) { this.code = code; return this; },
  send(body) { process.stdout.write(`${this.code} ${headers['cache-control']}\n${body}`); }
};
const query = Object.fromEntries(new URLSearchParams(arg('--query') || ''));
await handler({ query, headers: { host: process.argv[2] || '127.0.0.1', 'x-forwarded-proto': 'http' } }, res);
