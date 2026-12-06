// Страница одной устрицы: /oysters/<id> (RU), /ro/oysters/<id> (RO), /en/oysters/<id> (EN), rewrite в vercel.json -> ?id=&lang=.
// Данные — та же таблица oysters, что и в меню; всё из базы экранируется (в текстах разрешены только <strong>/<b>/<em>/<i>/<br>, как в меню).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { storeGet } from './menu-page.js';

const SITE = 'https://www.oysters-lab.com';
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const T = {
  ru: {
    prefix: '', h1: n => `Устрицы ${n}`, menu: 'Меню', oysters: 'Устрицы', unit: 'за шт.', unavailable: 'Нет в наличии',
    taste: 'Вкусовой профиль', of10: 'из 10', sal: 'Солёность', iod: 'Йодистость', sw: 'Сладость', meat: 'Мясистость',
    origin: 'Происхождение', facts: 'Интересные факты', others: 'Другие устрицы в меню',
    call: 'Позвонить: 076 870 870', wa_text: n => `Здравствуйте! Хочу заказать устрицы ${n}.`,
    del_title: 'Доставка по Кишинёву',
    del_text: 'Устрицы откроем заранее и привезём на льду, с лимоном и соусом миньонет. Доставка — 100 MDL, от 1000 MDL — бесплатно. Оплата при получении.',
    del_link: 'Условия доставки', del_article: 'Как мы доставляем устрицы',
    back: 'Открыть в меню', eat: 'Как правильно есть устрицы', wine: 'Какое вино подходит к устрицам',
    blog: { del: '/blog/dostavka-ustric-kishinev', eat: '/blog/kak-est-ustricy', wine: '/blog/vino-k-ustricam' },
    title: (n, terroir, price) => `Устрицы ${n} — ${terroir ? terroir + ', ' : ''}${price} MDL | Oyster's LAB`,
    desc_tail: 'Ресторан и доставка по Кишинёву.',
    ab_nav: 'Быстрые действия', ab_call: 'Позвонить', ab_del: 'Доставка', ab_call_aria: 'Позвонить: 076 870 870',
    ab_wa_aria: 'Забронировать столик через WhatsApp', ab_tg_aria: 'Написать в Telegram', ab_viber_aria: 'Написать в Viber', ab_del_aria: 'Доставка: условия и цены',
    ab_wa_text: "Здравствуйте! Хочу забронировать столик в Oyster's Lab на … человек, дата и время: …",
    addr: 'ул. Александру Бернардацци, 64, Кишинёв', hours: 'Пн–Пт 12–22 · Сб–Вс 11–22',
    nf_title: 'Устрица не найдена', nf_text: 'Такой устрицы нет в меню. Посмотрите весь список:', err_title: 'Страница временно недоступна', err_text: 'Попробуйте обновить страницу через минуту.'
  },
  ro: {
    prefix: '/ro', h1: n => `Stridii ${n}`, menu: 'Meniu', oysters: 'Stridii', unit: 'per buc.', unavailable: 'Indisponibil',
    taste: 'Profil gustativ', of10: 'din 10', sal: 'Salinitate', iod: 'Iod', sw: 'Dulceață', meat: 'Cărnozitate',
    origin: 'Origine', facts: 'Fapte interesante', others: 'Alte stridii din meniu',
    call: 'Sunați: 076 870 870', wa_text: n => `Bună ziua! Aș dori să comand stridii ${n}.`,
    del_title: 'Livrare în Chișinău',
    del_text: 'Deschidem stridiile în prealabil și le aducem pe gheață, cu lămâie și sos mignonette. Livrarea costă 100 MDL, gratuit de la 1000 MDL. Plata la primire.',
    del_link: 'Condiții de livrare', del_article: 'Cum livrăm stridiile',
    back: 'Deschide în meniu', eat: 'Cum se mănâncă stridiile corect', wine: 'Ce vin se potrivește cu stridiile',
    blog: { del: '/ro/blog/livrare-stridii-chisinau', eat: '/ro/blog/cum-se-mananca-stridiile', wine: '/ro/blog/vin-la-stridii' },
    title: (n, terroir, price) => `Stridii ${n} — ${terroir ? terroir + ', ' : ''}${price} MDL | Oyster's LAB`,
    desc_tail: 'Restaurant și livrare în Chișinău.',
    ab_nav: 'Acțiuni rapide', ab_call: 'Sunați', ab_del: 'Livrare', ab_call_aria: 'Sunați: 076 870 870',
    ab_wa_aria: 'Rezervați o masă prin WhatsApp', ab_tg_aria: 'Scrieți-ne pe Telegram', ab_viber_aria: 'Scrieți-ne pe Viber', ab_del_aria: 'Livrare: condiții și prețuri',
    ab_wa_text: "Bună ziua! Aș dori să rezerv o masă la Oyster's Lab pentru … persoane, data și ora: …",
    addr: 'str. Alexandru Bernardazzi, 64, Chișinău', hours: 'Lu–Vi 12–22 · Sâ–Du 11–22',
    nf_title: 'Stridia nu a fost găsită', nf_text: 'Această stridie nu este în meniu. Vedeți lista completă:', err_title: 'Pagina este temporar indisponibilă', err_text: 'Reîncărcați pagina peste un minut.'
  },
  en: {
    prefix: '/en', h1: n => `${n} oysters`, menu: 'Menu', oysters: 'Oysters', unit: 'each', unavailable: 'Unavailable',
    taste: 'Taste profile', of10: 'out of 10', sal: 'Salinity', iod: 'Iodine', sw: 'Sweetness', meat: 'Meatiness',
    origin: 'Origin', facts: 'Interesting facts', others: 'More oysters on the menu',
    call: 'Call: 076 870 870', wa_text: n => `Hello! I'd like to order ${n} oysters.`,
    del_title: 'Delivery in Chișinău',
    del_text: 'We open the oysters in advance and bring them on ice, with lemon and mignonette sauce. Delivery is 100 MDL, free from 1000 MDL. Pay on delivery.',
    del_link: 'Delivery terms', del_article: 'How we deliver oysters',
    back: 'Open in the menu', eat: 'How to eat oysters', wine: 'What wine goes with oysters',
    blog: { del: '/en/blog/oyster-delivery-chisinau', eat: '/en/blog/how-to-eat-oysters', wine: '/en/blog/wine-with-oysters' },
    title: (n, terroir, price) => `${n} oysters — ${terroir ? terroir + ', ' : ''}${price} MDL | Oyster's LAB Chisinau`,
    desc_tail: 'Restaurant and delivery in Chișinău.',
    ab_nav: 'Quick actions', ab_call: 'Call', ab_del: 'Delivery', ab_call_aria: 'Call: 076 870 870',
    ab_wa_aria: 'Book a table via WhatsApp', ab_tg_aria: 'Message us on Telegram', ab_viber_aria: 'Message us on Viber', ab_del_aria: 'Delivery: terms and prices',
    ab_wa_text: "Hello! I'd like to book a table at Oyster's Lab for … people, date and time: …",
    addr: '64 Alexandru Bernardazzi St., Chișinău', hours: 'Mon–Fri 12–22 · Sat–Sun 11–22',
    nf_title: 'Oyster not found', nf_text: 'This oyster is not on the menu. See the full list:', err_title: 'Page temporarily unavailable', err_text: 'Please reload the page in a minute.'
  }
};

const S = (p, w = 18) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  logo: S('<path d="M12 3.5C7.6 3.5 4 6.8 4 11.2c0 4 3 7.6 8 9.3 5-1.7 8-5.3 8-9.3 0-4.4-3.6-7.7-8-7.7z"/><path d="M7.5 12.5c1.3-2 2.9-3 4.5-3s3.2 1 4.5 3"/><circle cx="12" cy="13.6" r="1.6" fill="currentColor" stroke="none"/>', 20),
  phone: S('<path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1.9.4 1.8.7 2.7a2 2 0 01-.5 2.1L8 9.8a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.7.7a2 2 0 011.7 2z"/>'),
  wa: S('<path d="M3.5 20.5l1.3-4.3A8.5 8.5 0 1112 20.5a8.5 8.5 0 01-4.2-1.1z"/><path d="M9 8.5c0 3.6 2.9 6.5 6.5 6.5l.9-1.6-2.2-1-1 .9a4 4 0 01-2.5-2.5l.9-1-1-2.2z"/>'),
  tg: S('<path d="M21.5 4L2.5 11.3l6 2.2L18 7l-7.2 8.1L17 20z"/><path d="M8.5 13.5V19l2.8-3.2"/>'),
  viber: S('<path d="M12 3c5.2 0 8.5 2.6 8.5 7.7S17.2 18.4 12 18.4c-.7 0-1.4 0-2-.1L7 21v-3.4c-2.4-1.3-3.5-3.6-3.5-6.9C3.5 5.6 6.8 3 12 3z"/><path d="M9.5 7.8c0 3 2 5.2 5 5.4l.8-1.2-1.6-.9-.7.6a3 3 0 01-1.6-1.7l.6-.7-.8-1.6z"/>'),
  truck: S('<path d="M1 6h13v10H1z"/><path d="M14 9h4l3 3v4h-7"/><circle cx="5.5" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/>')
};

export function esc(v) {
  return v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// Как rich() в menu.html: после экранирования возвращаем только голые <strong>, <b>, <em>, <i>, <br> (без атрибутов).
export const rich = v => esc(v).replace(/&lt;(\/?)(strong|b|em|i|br)\s*\/?&gt;/gi, (m, slash, tag) => `<${slash}${tag.toLowerCase()}>`);
const loc = (v, lang) => (v && typeof v === 'object' ? v[lang] || v.ru || v.en || v.ro || '' : v || '');
const plain = v => String(v || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,.;:—\s]+$/, '') + '…');
const price = p => (Number.isFinite(Number(p)) ? new Intl.NumberFormat('ru-RU').format(Number(p)).replace(/\s/g, ' ') : '—');
// Длинный текст о устрице: content/oysters/<id>.<lang>.md (свой файл, не из базы).
// Поддерживается: "## Заголовок", абзацы, списки "- ", **жирный**, [ссылка](/внутренний/путь). HTML-комментарии выкидываются,
// раздел без текста (например, вино с <!-- WINES: TODO -->) не выводится вовсе.
export function renderArticle(md) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (m, text, href) => `<a class="text-link" href="${href}">${text}</a>`);
  const sections = md.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').split(/^## +/m);
  return sections.map((sec, i) => {
    const [head, ...rest] = i ? sec.split('\n') : ['', ...sec.split('\n')];
    const blocks = rest.join('\n').trim().split(/\n\s*\n/).filter(b => b.trim()).map(b => {
      const lines = b.trim().split('\n');
      return lines.every(l => /^- /.test(l)) ? `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>` : `<p>${inline(lines.join(' '))}</p>`;
    });
    if (!blocks.length) return '';  // пустой раздел — без заголовка
    // Разделы свёрнуты, чтобы страница не была «полотном»; текст при этом в HTML, Google его читает.
    return head.trim() ? `<details class="acc"><summary><h2>${inline(head.trim())}</h2></summary>\n${blocks.join('\n')}\n</details>` : blocks.join('\n');
  }).filter(Boolean).join('\n');
}
async function loadArticle(id, lang) {
  try { return renderArticle(await readFile(path.join(process.cwd(), 'content', 'oysters', `${id}.${lang}.md`), 'utf8')); }
  catch { return ''; }  // файла нет — страница без длинного текста
}

// JSON внутри <script>: "<" как <, чтобы текст из базы не закрыл тег.
const ld = obj => JSON.stringify(obj).replace(/</g, '\\u003c');

export function page({ lang, title, desc, canonical, alternates = '', head = '', body, ogType = 'website' }) {
  const t = T[lang];
  const wa = 'https://wa.me/37376870870?text=' + encodeURIComponent(t.ab_wa_text);
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <meta name="theme-color" content="#070b11">
    <meta name="color-scheme" content="dark">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(desc)}">
${canonical ? `    <link rel="canonical" href="${canonical}">\n${alternates}    <meta property="og:type" content="${ogType}">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(desc)}">
    <meta property="og:url" content="${canonical}">
    <meta property="og:image" content="${SITE}/og.jpg">
    <meta property="og:locale" content="${{ ru: 'ru_RU', ro: 'ro_RO', en: 'en_US' }[lang]}">
    <meta property="og:site_name" content="Oyster's LAB">
    <meta name="twitter:card" content="summary_large_image">\n` : '    <meta name="robots" content="noindex">\n'}    <link rel="icon" href="/favicon.ico" sizes="any">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <!-- display=optional: RO text needs a second (latin-ext) font file; a late swap re-wraps paragraphs (CLS). -->
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,600;9..40,700&family=Cormorant+Garamond:wght@500;600;700&display=optional"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=optional">
    <link rel="stylesheet" href="/page.css">
    <script defer src="/_vercel/insights/script.js"></script>
${head}</head>
<body>
<header class="topbar">
    <div class="wrap">
        <a class="brand" href="${t.prefix || '/'}" aria-label="Oyster's LAB — ${esc(t.menu)}"><span class="brand-mark">${ICON.logo}</span><span class="brand-name">Oyster's LAB</span></a>
        <div class="top-actions"><a class="top-link" href="${t.prefix || '/'}">${esc(t.menu)}</a></div>
    </div>
</header>
<main>
${body}
</main>
<footer>
    <div class="wrap">
        <div class="foot-brand">Oyster's LAB</div>
        <div>from the seabed</div>
        <nav class="foot-links" aria-label="Links">
            <a href="${t.prefix || '/'}">${esc(t.menu)}</a>
            <a href="${t.prefix}/about#delivery">${esc(t.ab_del)}</a>
            <a href="https://www.instagram.com/oysters_lab/" target="_blank" rel="noopener">Instagram</a>
            <a href="tel:+37376870870">076 870 870</a>
        </nav>
        <p>${esc(t.addr)} · ${esc(t.hours)}</p>
    </div>
</footer>
<nav class="action-bar" aria-label="${esc(t.ab_nav)}">
    <a class="primary" href="tel:+37376870870" aria-label="${esc(t.ab_call_aria)}">${ICON.phone}<span>${esc(t.ab_call)}</span></a>
    <a href="${esc(wa)}" target="_blank" rel="noopener" aria-label="${esc(t.ab_wa_aria)}">${ICON.wa}<span>WhatsApp</span></a>
    <a href="https://t.me/+37376870870" target="_blank" rel="noopener" aria-label="${esc(t.ab_tg_aria)}">${ICON.tg}<span>Telegram</span></a>
    <a href="viber://chat?number=%2B37376870870" aria-label="${esc(t.ab_viber_aria)}">${ICON.viber}<span>Viber</span></a>
    <a href="${t.prefix}/about#delivery" aria-label="${esc(t.ab_del_aria)}">${ICON.truck}<span>${esc(t.ab_del)}</span></a>
</nav>
</body>
</html>`;
}

export function renderOyster(o, all, lang, { optimizeImages = true, article = '' } = {}) {
  const t = T[lang];
  const id = encodeURIComponent(o.id);
  const url = lang => `${SITE}${T[lang].prefix}/oysters/${id}`;
  const canonical = url(lang);
  const name = String(o.name || o.id);
  const terroir = loc(o.terroir, lang);
  const desc = loc(o.description, lang);
  const place = loc(o.origin?.place, lang), region = loc(o.origin?.region, lang), originText = loc(o.origin?.text, lang);
  const facts = (o.facts?.[lang] || o.facts?.ru || []).filter(f => f && String(f).trim());
  const available = o.available !== false;
  const img = /^https:\/\//.test(o.image_url || '') ? o.image_url : '';
  const imgSrc = img && optimizeImages ? `/_vercel/image?url=${encodeURIComponent(img)}&w=1080&q=70` : img;
  const menuHref = `${t.prefix || '/'}#${id}`;
  const metaDesc = cut(`${name}${terroir ? ` (${terroir})` : ''}: ${plain(desc)}`, 150) + ' ' + t.desc_tail;
  const others = all.filter(x => x.id !== o.id && ID_RE.test(String(x.id)));

  const jsonld = [{
    '@context': 'https://schema.org', '@type': 'Product', name: t.h1(name), description: plain(desc) || undefined,
    image: img || `${SITE}/og.jpg`, url: canonical, category: 'Oysters',
    offers: { '@type': 'Offer', price: String(Number(o.price) || 0), priceCurrency: 'MDL', url: canonical,
      availability: available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      seller: { '@type': 'Restaurant', name: "Oyster's LAB", url: `${SITE}/` } }
  }, {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: t.menu, item: `${SITE}${t.prefix || '/'}` },
      { '@type': 'ListItem', position: 2, name, item: canonical }
    ]
  }];
  const alternates = ['ru', 'ro', 'en'].map(l => `    <link rel="alternate" hreflang="${l}" href="${url(l)}">\n`).join('') +
    `    <link rel="alternate" hreflang="x-default" href="${url('ru')}">\n`;

  const meters = ['sal', 'iod', 'sw', 'meat'].map(k => {
    const v = Math.max(0, Math.min(10, Math.round(Number(o[k]) || 0)));
    return `<div><div class="taste-meta"><span>${esc(t[k])}</span><b>${v}<small>/10</small></b></div>
            <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${v}" aria-label="${esc(t[k])}: ${v} ${esc(t.of10)}">${Array.from({ length: 10 }, (_, i) => `<i${i < v ? ' class="on"' : ''}></i>`).join('')}</div></div>`;
  }).join('\n            ');

  const body = `<div class="wrap">
    <nav class="crumbs" aria-label="breadcrumbs"><a href="${t.prefix || '/'}">${esc(t.menu)}</a> › <a href="${menuHref}">${esc(t.oysters)}</a> › ${esc(name)}</nav>
    <div class="badges">${o.badge ? `<span class="badge">${esc(o.badge)}</span>` : ''}${available ? '' : `<span class="badge danger">${esc(t.unavailable)}</span>`}</div>
    <h1>${esc(t.h1(name))}</h1>
    ${terroir ? `<p class="terroir">${esc(terroir)}</p>` : ''}
    <p class="price"><b>${price(o.price)}</b><span class="cur">MDL</span><span>${esc(t.unit)}</span></p>
    ${imgSrc ? `<div class="photo"><img src="${esc(imgSrc)}" alt="${esc(t.h1(name))}" width="1080" height="810" decoding="async"></div>` : ''}
    <div class="cta">
        <a class="btn btn-gold" href="tel:+37376870870">${ICON.phone}<span>${esc(t.call)}</span></a>
        <a class="btn btn-ghost" href="${esc('https://wa.me/37376870870?text=' + encodeURIComponent(t.wa_text(name)))}" target="_blank" rel="noopener">${ICON.wa}<span>WhatsApp</span></a>
        <a class="btn btn-ghost" href="https://t.me/+37376870870" target="_blank" rel="noopener">${ICON.tg}<span>Telegram</span></a>
        <a class="btn btn-ghost" href="viber://chat?number=%2B37376870870">${ICON.viber}<span>Viber</span></a>
    </div>
    ${desc ? `<p class="desc">${rich(desc)}</p>` : ''}
    <section class="card" aria-label="${esc(t.taste)}">
        <div class="label">${esc(t.taste)}</div>
        <div class="taste">
            ${meters}
        </div>
    </section>
    ${place || region || originText ? `<section class="card" aria-label="${esc(t.origin)}">
        <div class="label">${esc(t.origin)}</div>
        <div class="origin"><span class="flag" aria-hidden="true">${esc(o.origin?.flag || '🌊')}</span><div><b>${esc(place)}</b>${region ? `<small>${esc(region)}</small>` : ''}</div></div>
        ${originText ? `<p>${rich(originText)}</p>` : ''}
    </section>` : ''}
    ${!article && facts.length ? `<section class="card" aria-label="${esc(t.facts)}">
        <div class="label">${esc(t.facts)}</div>
        <ol class="facts">${facts.map((f, i) => `<li><span aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><p>${rich(f)}</p></li>`).join('')}</ol>
    </section>` : ''}
    ${article ? `<article class="prose long">
${article}
    </article>` : ''}
    <section class="card gold">
        <h2>${esc(t.del_title)}</h2>
        <p>${esc(t.del_text)}</p>
        <ul class="links">
            <li><a class="text-link" href="${t.prefix}/about#delivery">${esc(t.del_link)}</a></li>
            <li><a class="text-link" href="${t.blog.del}">${esc(t.del_article)}</a></li>
            <li><a class="text-link" href="${t.blog.eat}">${esc(t.eat)}</a></li>
            <li><a class="text-link" href="${t.blog.wine}">${esc(t.wine)}</a></li>
            <li><a class="text-link" href="${menuHref}">${esc(t.back)} →</a></li>
        </ul>
    </section>
    ${others.length ? `<h2>${esc(t.others)}</h2>
    <ul class="others">${others.map(x => `<li><a href="${t.prefix}/oysters/${encodeURIComponent(x.id)}"><b>${esc(x.name)}</b><small>${price(x.price)} MDL</small></a></li>`).join('')}</ul>` : ''}
</div>`;

  return page({
    lang, canonical, alternates, body,
    title: t.title(name, terroir, price(o.price)), desc: metaDesc,
    head: `    <script type="application/ld+json">${ld(jsonld)}</script>\n`
  });
}

function message(lang, title, text) {
  const t = T[lang];
  return page({ lang, title: `${title} | Oyster's LAB`, desc: text, body: `<div class="wrap prose">
    <h1>${esc(title)}</h1>
    <p>${esc(text)} <a href="${t.prefix || '/'}#">${esc(t.menu)}</a></p>
</div>` });
}

export default async function handler(req, res) {
  const lang = Object.hasOwn(T, req.query?.lang ?? '') ? req.query.lang : 'ru';
  const id = String(req.query?.id || '');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  let oysters;
  try {
    oysters = ID_RE.test(id) ? await storeGet('oysters?select=*') : [];
    if (!Array.isArray(oysters)) throw new Error('bad data');
  } catch (e) {
    console.error('[oyster-page]', e && e.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).send(message(lang, T[lang].err_title, T[lang].err_text));
  }
  const o = oysters.find(x => String(x.id) === id);
  // CDN держит страницу 5 минут, как главную; 404 — минуту (вдруг устрицу только что добавили).
  if (!o) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    return res.status(404).send(message(lang, T[lang].nf_title, T[lang].nf_text));
  }
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
  const host = String(req.headers.host || '');
  const article = await loadArticle(id, lang);
  return res.status(200).send(renderOyster(o, oysters, lang, { optimizeImages: !/^(localhost|127\.)/.test(host), article }));
}
