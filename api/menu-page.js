// Главная (/) с меню прямо в HTML: поисковики видят блюда и устриц без JS.
// Шаблон — menu.html. Его же клиентский скрипт рисует разметку (тот же код, что в браузере,
// поэтому серверная и клиентская разметка совпадают), а данные вкладываются JSON-ом,
// чтобы браузер не запрашивал их повторно. Любая ошибка или таймаут при чтении данных —
// отдаём menu.html как есть, и меню грузится в браузере, как раньше.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { STORE_URL } from './_lib.js';

const TEMPLATE = path.join(process.cwd(), 'menu.html');
const TIMEOUT_MS = 3000;
const SITE = 'https://www.oysters-lab.com';
export const HOME_PATH = { ru: '/', ro: '/ro', en: '/en' };
let templatePromise = null;

// menu.html — шаблон главной (его же использует api/oyster-page.js).
export function loadTemplate() {
  return (templatePromise ||= readFile(TEMPLATE, 'utf8').catch(e => { templatePromise = null; throw e; }));
}

// Раздел меню из menu.json в R2. p — в старом формате REST-пути ('food_items?select=*&order=sort_order.asc'):
// берём раздел по имени таблицы, сортируем, если просили order=sort_order.
export async function storeGet(p, signal = AbortSignal.timeout(TIMEOUT_MS)) {
  const k = SNAP_KEY[p.split('?')[0]];
  // Несколько разделов для одной страницы — один запрос к R2.
  if (Date.now() - store.t > 2000) store = { t: Date.now(), p: loadStore(signal) };
  const data = await store.p;
  const rows = [...(data[k] || [])];
  return /order=sort_order/.test(p) ? rows.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)) : rows;
}
let store = { t: 0, p: null };
async function loadStore(signal) {
  try {
    const r = await fetch(STORE_URL, { signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${STORE_URL}`);
    return await r.json();
  } catch (e) {
    // R2 недоступен — меню из снимка data/menu.json, чтобы QR у столов не вели в пустоту.
    console.error('[storeGet] snapshot fallback:', e && e.message);
    return JSON.parse(await readFile(SNAPSHOT, 'utf8'));
  }
}
const SNAPSHOT = path.join(process.cwd(), 'data/menu.json');
const SNAP_KEY = { oysters: 'oysters', food_categories: 'categories', food_items: 'items', site_photos: 'site_photos' };

// Пустые контейнеры в шаблоне, которые клиент заполняет через $(id).innerHTML.
const SLOTS = ['food-tabs', 'food-cards-container', 'tabs', 'cards-container'];

async function fetchData(html) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // Те же запросы, что делает страница (loadData в menu.html).
  const get = p => storeGet(p, signal);
  const [oysters, categories, items] = await Promise.all([
    get('oysters?select=*'),
    get('food_categories?select=*&order=sort_order.asc'),
    get('food_items?select=*&order=sort_order.asc')
  ]);
  if (!Array.isArray(oysters) || !Array.isArray(categories) || !Array.isArray(items)) throw new Error('bad data');
  return { oysters, categories, items };
}

// Выполняем клиентский скрипт страницы в песочнице с минимальной заглушкой DOM.
// tail — код, который выполняется после скрипта; els — innerHTML, записанный в контейнеры.
function runPageScript(html, origin, lang, tail, data) {
  const start = html.lastIndexOf('<script>');
  const end = html.indexOf('</script>', start);
  const script = html.slice(start + '<script>'.length, end);
  const els = {};
  const noop = () => {};
  const el = () => ({ innerHTML: '', setAttribute: noop, parentElement: null, classList: { add: noop, remove: noop, toggle: noop } });
  const u = new URL(HOME_PATH[lang], origin);
  const sandbox = {
    __data: data, __lang: lang, __ui: null, URL, console, encodeURIComponent,
    location: { protocol: u.protocol, hostname: u.hostname, href: u.href, pathname: u.pathname, hash: '' },
    navigator: { languages: ['ru'] },
    window: { addEventListener: noop },
    document: { getElementById: id => (els[id] ||= el()), querySelector: () => null, querySelectorAll: () => [], addEventListener: noop }
  };
  vm.runInNewContext(`${script}\n;__ui = UI[__lang];\n${tail}`, sandbox, { timeout: 1000 });
  return { els, t: sandbox.__ui };
}

const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// /ro и /en: язык, заголовки, canonical и все подписи с data-t в самом HTML (для поисковиков и без JS).
function localizeHead(html, lang, t) {
  if (lang === 'ru') return html;
  const url = SITE + HOME_PATH[lang];
  const locale = { ru: 'ru_RU', ro: 'ro_RO', en: 'en_US' };
  return html
    .replace('<html lang="ru">', `<html lang="${lang}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escAttr(t.title)}</title>`)
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*"/g, (m, a) => `${a}${escAttr(t.meta_desc)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, (m, a) => `${a}${escAttr(t.title)}"`)
    .replace(/(<link rel="canonical" href=")[^"]*"/, (m, a) => `${a}${url}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, (m, a) => `${a}${url}"`)
    .replace(/(<meta property="og:locale(?::alternate)?" content=")(\w+)"/g, (m, a, l) => `${a}${l === locale[lang] ? 'ru_RU' : l === 'ru_RU' ? locale[lang] : l}"`)
    .replace(/(data-t="(\w+)"[^>]*>)([^<]*)</g, (m, open, k, text) => t[k] ? `${open}${escAttr(t[k])}<` : m)
    .replace(/aria-label="[^"]*"( data-t-aria="(\w+)")/g, (m, rest, k) => t[k] ? `aria-label="${escAttr(t[k])}"${rest}` : m)
    .replace(/(data-lang="(\w+)" aria-pressed=")\w+"/g, (m, a, l) => `${a}${l === lang}"`)
    .replace(/(class="wa-link" href="https:\/\/wa\.me\/37376870870\?text=)[^"]*"/g, (m, a) => `${a}${escAttr(encodeURIComponent(t.wa_text))}"`)
    .replace(/href="\/(about|wines)/g, (m, page) => `href="${HOME_PATH[lang]}/${page}`);  // «О нас» и «Вина» на том же языке
}

export function renderMenu(html, data, origin, lang = 'ru') {
  const { els, t } = runPageScript(html, origin, lang, `currentLang = __lang;
applyData(__data.oysters, __data.categories, __data.items);
renderTabs(); renderCards(); renderFoodTabs(); renderFoodCards();`, data);

  let out = localizeHead(html, lang, t);
  for (const id of SLOTS) {
    const re = new RegExp(`(<div [^>]*id="${id}"[^>]*>)(</div>)`);
    if (!re.test(out) || !els[id]?.innerHTML) throw new Error(`slot ${id} not rendered`);
    out = out.replace(re, (m, open, close) => open + els[id].innerHTML + close);
  }
  // Данные для клиента; "<" экранируем, чтобы текст из базы не закрыл тег </script>.
  const json = JSON.stringify({ ...data, lang }).replace(/</g, '\\u003c');
  const at = out.lastIndexOf('<script>');
  return `${out.slice(0, at)}<script type="application/json" id="menu-data">${json}</script>\n${out.slice(at)}`;
}

export default async function handler(req, res) {
  const html = await loadTemplate();
  const lang = HOME_PATH[req.query?.lang] ? req.query.lang : 'ru';  // /ro и /en приходят rewrite-ом с ?lang=
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  const origin = `${proto}://${req.headers.host}/`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  try {
    const data = await fetchData(html);
    const page = renderMenu(html, data, origin, lang);
    // CDN держит страницу 5 минут (правки из админки видны через ~5 мин), браузер всегда спрашивает CDN.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
    return res.status(200).send(page);
  } catch (e) {
    console.error('[menu-page] fallback to client-side menu:', e && e.message);
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    let page = html;
    try { if (lang !== 'ru') page = localizeHead(html, lang, runPageScript(html, origin, lang, '').t); } catch { /* отдаём как есть */ }
    return res.status(200).send(page);
  }
}
