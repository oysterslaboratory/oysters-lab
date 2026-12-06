// Страницы о морепродуктах (/moreprodukty-kishinev, /krevetki-kishinev, ... и их RO/EN версии).
// Текст — в content/seafood/*.html, цены и вес — только из админки: метки [[p:...]] и [[w:...]]
// заменяются значениями из админки — menu.json в R2 (при сбое — из снимка data/menu.json, как на главной).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { storeGet } from './menu-page.js';

export const PAGES = {
  'moreprodukty-kishinev': 'ru', 'krevetki-kishinev': 'ru', 'midii-kishinev': 'ru', 'plato-moreproduktov': 'ru',
  'ro/fructe-de-mare-chisinau': 'ro', 'ro/creveti-chisinau': 'ro', 'ro/midii-chisinau': 'ro', 'ro/platou-fructe-de-mare-chisinau': 'ro',
  'en/seafood-chisinau': 'en', 'en/shrimp-chisinau': 'en', 'en/mussels-chisinau': 'en', 'en/seafood-platter-chisinau': 'en'
};
const NO_PRICE = { ru: 'см. меню', ro: 'vezi meniul', en: 'see the menu' };

const UNIT = { ru: { g: 'г', kg: 'кг', pcs: 'шт.' }, ro: { g: 'g', kg: 'kg', pcs: 'buc.' }, en: { g: 'g', kg: 'kg', pcs: 'pcs' } };

// Вес из админки пишется по-русски ("250 гр", "1200 г", "2 шт") — переводим единицы на язык страницы, от 1000 г — в кг.
export function formatWeight(raw, lang) {
  const m = String(raw).trim().match(/^(\d+(?:[.,]\d+)?)\s*(кг|kg|гр|г|gr|g|шт\.?|pcs|buc\.?)?$/i);
  if (!m) return String(raw).trim();
  const n = parseFloat(m[1].replace(',', '.'));
  const u = (m[2] || 'г').toLowerCase();
  const pcs = /^(шт|pcs|buc)/.test(u);
  if (pcs) return `${n} ${UNIT[lang].pcs}`;
  const g = /^(кг|kg)$/.test(u) ? n * 1000 : n;
  if (g < 1000) return `${g} ${UNIT[lang].g}`;
  const kg = String(+(g / 1000).toFixed(2));
  return `${lang === 'en' ? kg : kg.replace('.', ',')} ${UNIT[lang].kg}`;
}

// Метки [[p:item|oyster:<id>]] — цена, [[w:item:<id>]] — вес/количество; всё из админки.
export function fillPrices(html, { oysters = [], items = [] }, lang) {
  return html.replace(/\[\[(p|w):(item|oyster):([\w-]+)\]\]/g, (m, what, kind, id) => {
    const row = (kind === 'oyster' ? oysters : items).find(x => String(x.id) === id);
    if (what === 'w') {
      if (row?.weight) return formatWeight(row.weight, lang).replace(/[<>&"]/g, '');
    } else {
      const n = Number(row?.price);
      if (row && row.price != null && Number.isFinite(n)) return `${n} MDL`;
    }
    console.error('[seafood-page] no', what === 'w' ? 'weight' : 'price', 'for', kind, id);
    return NO_PRICE[lang];
  });
}

export default async function handler(req, res) {
  const p = String(req.query?.p || '');
  const lang = Object.hasOwn(PAGES, p) ? PAGES[p] : null;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!lang) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).send('Not found');
  }
  const html = await readFile(path.join(process.cwd(), 'content', 'seafood', `${p.replace('/', '__')}.html`), 'utf8');
  let data = {};
  try {
    const [oysters, items] = await Promise.all([storeGet('oysters?select=id,price'), storeGet('food_items?select=id,price,weight')]);
    data = { oysters: Array.isArray(oysters) ? oysters : [], items: Array.isArray(items) ? items : [] };
  } catch (e) {
    console.error('[seafood-page]', e && e.message);
  }
  // CDN держит 5 минут, как главную и страницы устриц: новая цена из админки появится максимум через 5 минут.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
  return res.status(200).send(fillPrices(html, data, lang));
}
