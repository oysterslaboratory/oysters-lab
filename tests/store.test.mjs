// Self-check of the R2-backed store: admin CRUD. R2 is faked via fetch.
//   node tests/store.test.mjs
import assert from 'node:assert';
import jwt from 'jsonwebtoken';

process.env.R2_ACCESS_KEY_ID = 'id'; process.env.R2_SECRET_ACCESS_KEY = 'secret'; process.env.JWT_SECRET = 'test';
const objects = new Map([['menu.json', { body: JSON.stringify({ oysters: [{ id: 'a', name: 'A', price: 1 }], categories: [{ id: 'c1', label: { ru: 'К' }, sort_order: 2 }, { id: 'c0', label: { ru: 'Н' }, sort_order: 1 }], items: [{ id: 'i1', category_id: 'c1', name: { ru: 'Б' } }], site_photos: [] }), v: 1 }]]);
globalThis.fetch = async (url, { method, headers, body }) => {
  const key = decodeURIComponent(new URL(url).pathname.split('/').slice(2).join('/'));
  assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=id\//);
  const o = objects.get(key);
  if (method === 'GET') {
    if (!o) return new Response('no', { status: 404 });
    return new Response(o.body, { headers: { etag: `"${o.v}"` } });
  }
  assert.equal(headers['if-match'], undefined);
  objects.set(key, { body, v: (o?.v || 0) + 1 });
  return new Response('', { status: 200 });
};

const auth = { authorization: 'Bearer ' + jwt.sign({ role: 'admin' }, 'test', { algorithm: 'HS256', issuer: 'oysters-lab', audience: 'oysters-lab-admin' }) };
const call = async (mod, req) => {
  const { default: h } = await import(`../api/${mod}.js`);
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await h({ query: {}, headers: auth, ...req }, res);
  return res;
};
const menu = () => JSON.parse(objects.get('menu.json').body);

let r = await call('food-categories', { method: 'GET' });
assert.deepEqual(r.body.map(c => c.id), ['c0', 'c1'], 'GET sorted by sort_order');
r = await call('oysters', { method: 'POST', body: { id: 'b', name: 'B', price: 5 } });
assert.equal(r.code, 200); assert.equal(menu().oysters[1].available, true, 'new row gets defaults');
r = await call('oysters', { method: 'POST', body: { id: 'a', name: 'A2', price: 2 } });
assert.equal(menu().oysters[0].name, 'A2'); assert.equal(menu().oysters.length, 2, 'upsert keeps position');
r = await call('food-items', { method: 'PATCH', body: { id: 'i1', hidden: true } });
assert.equal(r.code, 200); assert.equal(menu().items[0].hidden, true, 'patched');
r = await call('food-items', { method: 'PATCH', body: { id: 'nope', hidden: true } });
assert.equal(r.code, 404);
r = await call('food-categories', { method: 'DELETE', query: { id: 'c1' } });
assert.equal(r.code, 409, 'category with dishes is not deleted'); assert.equal(menu().categories.length, 2);
r = await call('food-categories', { method: 'DELETE', query: { id: 'c0' } });
assert.equal(r.code, 200); assert.equal(menu().categories.length, 1);
r = await call('oysters', { method: 'POST', headers: {}, body: { id: 'x', name: 'X' } });
assert.equal(r.code, 401, 'no token, no write');

console.log('store ok');
