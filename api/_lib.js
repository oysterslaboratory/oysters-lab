// Общие помощники для API-роутов.
// Файлы с префиксом "_" Vercel не публикует как отдельные эндпоинты.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
export const JWT_OPTIONS = { algorithms: ['HS256'], issuer: 'oysters-lab', audience: 'oysters-lab-admin' };

// Проверяем подпись, алгоритм (защита от подмены alg), издателя и роль.
export function verifyToken(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ') || !process.env.JWT_SECRET) return false;
  const token = authHeader.slice(7).trim();
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET, JWT_OPTIONS);
    return payload && payload.role === 'admin';
  } catch {
    return false;
  }
}

export function noStore(res) {
  res.setHeader('Cache-Control', 'no-store');
}

// Отдаём клиенту общее сообщение, детали — только в логи.
export function serverError(res, error, context) {
  console.error(`[${context}]`, error);
  return res.status(500).json({ error: 'Ошибка сервера. Попробуйте ещё раз.' });
}

const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

// Белый список полей: всё, что не описано, отбрасывается (защита от mass assignment).
export function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (Object.prototype.hasOwnProperty.call(obj, f)) out[f] = obj[f];
  return out;
}

// Ключ таблицы → раздел в menu.json (формат совпадает со снимком data/menu.json).
const SECTION = { oysters: 'oysters', food_categories: 'categories', food_items: 'items', site_photos: 'site_photos' };
// Значения по умолчанию для новых записей (как были в колонках Supabase).
const DEFAULTS = {
  oysters: { available: true, terroir: {}, description: {}, origin: {}, facts: [] },
  food_categories: { label: {}, sort_order: 0 },
  food_items: { available: true, hidden: false, sort_order: 0 },
  site_photos: {}
};
const bySort = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0);

/**
 * Универсальный CRUD-обработчик для разделов menu.json с текстовым id.
 */
export function crudHandler({ table, fields, orderBy, validate, patchFields = [] }) {
  const sec = SECTION[table];
  return async function handler(req, res) {
    noStore(res);
    if (!verifyToken(req)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { id } = req.query;
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    try {
      switch (req.method) {
        case 'GET': {
          const { data } = await readStore();
          const rows = [...(data[sec] || [])];
          return res.status(200).json(orderBy ? rows.sort(bySort) : rows);
        }

        case 'POST': {
          if (!isValidId(body.id)) {
            return res.status(400).json({ error: 'ID: только латиница, цифры, - и _ (до 64 символов)' });
          }
          const row = pick(body, fields);
          const problem = validate ? validate(row) : null;
          if (problem) return res.status(400).json({ error: problem });
          const saved = await updateStore(data => {
            const rows = data[sec] ||= [];
            const i = rows.findIndex(r => r.id === row.id);
            if (i < 0) return rows[rows.push({ ...DEFAULTS[table], ...row }) - 1];
            return (rows[i] = { ...rows[i], ...row });
          });
          return res.status(200).json({ success: true, data: [saved] });
        }

        // Быстрое изменение флагов (скрыть/показать, в наличии) без пересохранения всей записи.
        case 'PATCH': {
          if (!isValidId(body.id)) return res.status(400).json({ error: 'Missing or invalid id' });
          const patch = pick(body, patchFields);
          if (!Object.keys(patch).length) return res.status(400).json({ error: 'Нечего обновлять' });
          if (Object.values(patch).some(v => typeof v !== 'boolean')) return res.status(400).json({ error: 'Некорректное значение' });
          const saved = await updateStore(data => {
            const rows = data[sec] || [];
            const i = rows.findIndex(r => r.id === body.id);
            return i < 0 ? null : (rows[i] = { ...rows[i], ...patch });
          });
          if (!saved) return res.status(404).json({ error: 'Запись не найдена' });
          return res.status(200).json({ success: true, data: saved });
        }

        case 'DELETE': {
          if (!isValidId(id)) return res.status(400).json({ error: 'Missing or invalid id' });
          const blocked = await updateStore(data => {
            if (sec === 'categories' && (data.items || []).some(i => i.category_id === id)) return true;
            data[sec] = (data[sec] || []).filter(r => r.id !== id);
            return false;
          });
          if (blocked) {
            return res.status(409).json({ error: 'Нельзя удалить: к записи привязаны другие данные (например, блюда в категории). Сначала перенесите или удалите их.' });
          }
          return res.status(200).json({ success: true });
        }

        default:
          res.setHeader('Allow', patchFields.length ? 'GET, POST, PATCH, DELETE' : 'GET, POST, DELETE');
          return res.status(405).json({ error: 'Method not allowed' });
      }
    } catch (e) {
      return serverError(res, e, `${table}:${req.method}`);
    }
  };
}

export function isNonNegativeNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

// Ссылки на картинки — только http(s), чтобы в <img src> не попал javascript:/data:.
export function isSafeUrl(v) {
  if (v === '' || v == null) return true;
  if (typeof v !== 'string' || v.length > 2048) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// Cloudflare R2 (S3-совместимый API): запросы с подписью AWS SigV4 на встроенном crypto, без aws-sdk.
// Ключи — R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY в Vercel; бакет публичен через r2.dev.
const R2_ACCOUNT = '4fa1fccb9afd0376318fb1707d284f2c';
const R2_BUCKET = 'oysters-lab-photos';
export const R2_PUBLIC = 'https://pub-27788716831e43f68d80030b0a1df151.r2.dev';
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
export const sigV4Key = (secret, date, region, service) =>
  hmac(hmac(hmac(hmac('AWS4' + secret, date), region), service), 'aws4_request');

async function r2Request(method, key, { body = '', headers: extra = {} } = {}) {
  const id = process.env.R2_ACCESS_KEY_ID, secret = process.env.R2_SECRET_ACCESS_KEY;
  if (!id || !secret) throw new Error('R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY не заданы');
  const host = `${R2_ACCOUNT}.r2.cloudflarestorage.com`;
  const path = `/${R2_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');  // 20261205T101500Z
  const date = amzDate.slice(0, 8);
  const hash = sha256(body);
  const all = { ...extra, host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
  const names = Object.keys(all).sort();
  const signed = names.join(';');
  const canonical = [method, path, '', ...names.map(k => `${k}:${all[k]}`), '', signed, hash].join('\n');
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const sig = crypto.createHmac('sha256', sigV4Key(secret, date, 'auto', 's3')).update(toSign).digest('hex');
  const { host: _h, ...sent } = all;
  return fetch(`https://${host}${path}`, {
    method, body: method === 'GET' ? undefined : body,
    headers: { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${signed}, Signature=${sig}` }
  });
}

export async function r2Put(key, body, type, { cacheControl = 'public, max-age=31536000, immutable', ifMatch } = {}) {
  const headers = { 'cache-control': cacheControl, 'content-type': type };
  if (ifMatch) headers['if-match'] = ifMatch;
  const r = await r2Request('PUT', key, { body, headers });
  if (r.status === 412) return null;  // объект успел измениться — вызывающий перечитает и повторит
  if (!r.ok) throw new Error(`R2 PUT ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return `${R2_PUBLIC}/${key}`;
}

// Все данные меню — один JSON в R2 (вместо таблиц Supabase): { oysters, categories, items, site_photos }.
// Сайт читает его по публичной ссылке, админка пишет через API.
export const STORE_KEY = 'menu.json';
export const STORE_URL = `${R2_PUBLIC}/${STORE_KEY}`;

export async function readStore() {
  const r = await r2Request('GET', STORE_KEY);
  if (!r.ok) throw new Error(`R2 GET ${r.status}`);
  return { data: await r.json(), etag: r.headers.get('etag') };
}

// Прочитать → изменить → записать, только если файл не поменялся за это время (If-Match), иначе повторить.
// fn меняет data на месте и возвращает результат для ответа.
export async function updateStore(fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, etag } = await readStore();
    const result = fn(data);
    const ok = await r2Put(STORE_KEY, JSON.stringify(data), 'application/json; charset=utf-8', { cacheControl: 'no-cache', ifMatch: etag });
    if (ok) return result;
  }
  throw new Error('menu.json: не удалось сохранить из-за одновременных изменений');
}
