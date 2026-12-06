"""Read-only smoke/regression tests for oysters-lab.com.

    python -I tests/smoke.py --base https://www.oysters-lab.com
    python -I tests/smoke.py --local          # serves the repo with cleanUrls on 127.0.0.1

Never logs in, never sends anything but GET. Exit code 0 = all checks passed.
"""
import argparse, html, json, os, re, subprocess, sys, threading, traceback, urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
MOBILE, DESKTOP = {"width": 390, "height": 844}, {"width": 1366, "height": 900}
# Vercel Web Analytics script: 404 locally and until it is enabled in the Vercel dashboard; reported, not failed
KNOWN_ISSUES = ["/_vercel/insights/"]
SITE = "https://www.oysters-lab.com"
ACTION_BAR = ["tel:+37376870870", "https://wa.me/37376870870?text=", "https://t.me/+37376870870",
              "viber://chat?number=%2B37376870870", "/about#delivery"]
RESULTS, KNOWN = [], set()


def check(name):
    def deco(fn):
        try:
            fn()
            RESULTS.append((name, True, ""))
            print(f"PASS  {name}", flush=True)
        except Exception as e:  # noqa: BLE001 - report every failure and keep going
            msg = str(e) or traceback.format_exc(limit=1).strip()
            RESULTS.append((name, False, msg))
            print(f"FAIL  {name}: {msg}", flush=True)
        return fn
    return deco


VERCEL_JWT = None  # set by --share for SSO-protected Vercel previews


def get(url, headers=None):
    h = {"User-Agent": "oysters-lab-smoke", **(headers or {})}
    if VERCEL_JWT and urlparse(url).hostname.endswith(".vercel.app"):
        h["Cookie"] = f"_vercel_jwt={VERCEL_JWT}"
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.headers.get("content-type", ""), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("content-type", ""), ""


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def render_menu(host, fail=False, fn="menu-page", query=""):
    """Run an api/ page function (api/menu-page.js is what Vercel serves at /) through tests/render-menu.mjs -> (status line, html)."""
    out = subprocess.run(["node", os.path.join(ROOT, "tests", "render-menu.mjs"), host, "--fn", fn, "--query", query] + (["--fail"] if fail else []),
                         capture_output=True, check=True, timeout=30, cwd=ROOT).stdout.decode("utf-8")
    head, _, page = out.partition("\n")
    return head, page


with open(os.path.join(ROOT, "vercel.json"), encoding="utf-8") as _f:
    # vercel.json rewrites to api/ functions, e.g. "/ro/oysters/:id" -> "/api/oyster-page?id=:id&lang=ro"
    REWRITES = [(re.compile("^" + re.sub(r":(\w+)", r"(?P<\1>[^/]+)", r["source"]) + "$"), r["destination"])
                for r in json.load(_f)["rewrites"] if r["destination"].startswith("/api/")]


class CleanUrls(SimpleHTTPRequestHandler):
    """Minimal stand-in for Vercel: vercel.json rewrites to api/*.js page functions, cleanUrls /about -> about.html."""
    def do_GET(self):
        path = urlparse(self.path).path
        hit = next(((m, dest) for rx, dest in REWRITES if (m := rx.match(path))), None)
        if not hit:
            return super().do_GET()
        m, dest = hit
        dest = re.sub(r":(\w+)", lambda g: m.group(g.group(1)), dest)
        fn, _, query = dest[len("/api/"):].partition("?")
        status, body = render_menu(self.headers["Host"], fn=fn, query=query)
        body = body.encode("utf-8")
        self.send_response(int(status.split()[0]))
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def translate_path(self, path):
        p = super().translate_path(path)
        return p + ".html" if not os.path.exists(p) and os.path.exists(p + ".html") else p

    def log_message(self, *a):
        pass


def serve_local(root):
    handler = lambda *a, **k: CleanUrls(*a, directory=root, **k)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_port}"


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # Windows console defaults to cp1252
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", help="site origin, e.g. https://www.oysters-lab.com")
    ap.add_argument("--local", action="store_true", help="serve this repo locally with cleanUrls")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--share", help="Vercel _vercel_share token for a protected preview")
    args = ap.parse_args()
    base = serve_local(ROOT) if args.local else (args.base or "").rstrip("/")
    if not base:
        ap.error("--base or --local is required")
    origin = urlparse(base).netloc
    is_local = urlparse(base).hostname in ("127.0.0.1", "localhost")
    print(f"Base: {base}\n")
    if args.share:  # SSO-protected Vercel preview: trade the share token for the _vercel_jwt cookie
        global VERCEL_JWT
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k): return None
        try:
            urllib.request.build_opener(NoRedirect).open(f"{base}/?_vercel_share={args.share}", timeout=30)
        except urllib.error.HTTPError as e:
            m = re.search(r"_vercel_jwt=([^;]+)", e.headers.get("set-cookie", "") or "")
            VERCEL_JWT = m and m.group(1)
        assert VERCEL_JWT, "could not get _vercel_jwt from the share link"

    # Menu data, fetched exactly like the page does (menu.json in R2, URL from page source).
    _, _, index_html = get(base + "/")
    store_url = re.search(r"STORE_URL\s*=\s*'([^']+)'", index_html).group(1)
    status, _, body = get(store_url)
    if status == 200:
        store = json.loads(body)
    else:
        print(f"  note: {store_url}: HTTP {status}, comparing against data/menu.json (the site's fallback)")
        with open(os.path.join(ROOT, "data", "menu.json"), encoding="utf-8") as f:
            store = json.load(f)
    def sb(path):
        rows = list(store[{"oysters": "oysters", "food_categories": "categories", "food_items": "items"}[path.split("?")[0]]])
        return sorted(rows, key=lambda r: r.get("sort_order") or 0) if "order=sort_order" in path else rows
    oysters = sb("oysters?select=*")
    cats = sb("food_categories?select=*&order=sort_order.asc")
    items = sb("food_items?select=*&order=sort_order.asc")
    cat_ids = {c["id"] for c in cats}
    visible = [i for i in items if i.get("hidden") is not True and i.get("category_id") in cat_ids]
    cat_ru = [c["label"]["ru"] if isinstance(c["label"], dict) else c["label"] for c in cats]
    print(f"Menu data: {len(cats)} categories {cat_ru}, {len(visible)} visible dishes, {len(oysters)} oysters\n")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=CHROME, headless=not args.headed)

        def new_page(viewport=MOBILE):
            ctx = browser.new_context(viewport=viewport, locale="en-US")  # / must stay RU even for an en-US browser (like Googlebot)
            if VERCEL_JWT:
                ctx.add_cookies([{"name": "_vercel_jwt", "value": VERCEL_JWT, "domain": origin, "path": "/"}])
            page = ctx.new_page()
            page.set_default_timeout(20000)
            return page

        def open_menu(page):
            page.goto(base + "/", wait_until="networkidle")
            page.wait_for_selector("#food-cards-container .dish-card")
            return page

        # 1. Pages
        @check("1. pages /, /about, /robots.txt, /sitemap.xml return 200")
        def _():
            bad = {p: s for p in ["/", "/about", "/robots.txt", "/sitemap.xml"] if (s := get(base + p)[0]) != 200}
            assert not bad, bad

        @check("1. /admin returns 200 and shows a login form (not submitted)")
        def _():
            assert get(base + "/admin")[0] == 200
            page = new_page()
            page.route("**/api/**", lambda r: r.abort())  # belt and braces: admin must not talk to the API
            page.goto(base + "/admin")
            assert page.locator("#passwordInput[type=password]").is_visible(), "no password field"
            page.context.close()

        # 2. Menu at both viewports
        for label, vp in (("mobile 390x844", MOBILE), ("desktop 1366x900", DESKTOP)):
            @check(f"2. menu renders all categories and visible dishes ({label})")
            def _(vp=vp):
                page = open_menu(new_page(vp))
                titles = page.locator("#food-cards-container .section-title").all_inner_texts()
                assert [t.strip() for t in titles] == cat_ru, f"categories {titles} != {cat_ru}"
                dishes = page.locator("#food-cards-container .dish-card")
                assert dishes.count() == len(visible), f"{dishes.count()} dishes rendered, menu.json has {len(visible)} visible"
                rows = page.eval_on_selector_all(".dish-card", "els => els.map(e => [e.querySelector('.dish-name')?.textContent.trim(), e.querySelector('.dish-price')?.textContent.trim()])")
                bad = [r for r in rows if not r[0] or not re.search(r"\d.*MDL$", r[1] or "")]
                assert not bad, f"dishes without name/price: {bad[:5]}"
                page.context.close()

        # 3. Oysters tab
        @check(f"3. oysters tab: {len(oysters)} oysters with name, price, origin; carousel next/prev")
        def _():
            page = open_menu(new_page())
            page.click('.nav-btn[data-section="oysters"]')
            assert page.locator("#tabs .tab").count() == len(oysters)
            cards = page.eval_on_selector_all("#cards-container .card", """els => els.map(e => ({
                name: e.querySelector('.oyster-name')?.textContent.trim(),
                price: e.querySelector('.price-tag')?.textContent.replace(/\\s+/g, ' ').trim(),
                origin: e.querySelector('.origin-place')?.textContent.trim()}))""")
            assert len(cards) == len(oysters)
            bad = [c for c in cards if not c["name"] or not re.search(r"\d.*MDL", c["price"] or "") or not c["origin"]]
            assert not bad, f"incomplete oyster cards: {bad}"
            active = lambda: page.locator("#cards-container .card.active").get_attribute("id")
            first = active()
            page.click("#cards-container .card.active .pager-btn.next")
            second = active()
            assert second != first, "next did not change oyster"
            page.click("#cards-container .card.active .pager-btn.prev")
            assert active() == first, "prev did not return to the first oyster"
            page.context.close()

        # 4. Language switch
        for path, probe in (("/", '[data-t="visit_title"]'), ("/about", "h1")):
            @check(f"4. language RU->RO->EN->RU changes UI text on {path}")
            def _(path=path, probe=probe):
                page = new_page()
                page.goto(base + path, wait_until="networkidle")
                state = lambda: (page.evaluate("document.documentElement.lang"), page.locator(probe).first.inner_text())
                seen = [state()]
                assert seen[0][0] == "ru", f"initial lang {seen[0][0]}"
                for lang in ("ro", "en", "ru"):
                    if path == "/about":  # the switcher navigates between /about, /ro/about, /en/about
                        with page.expect_navigation(wait_until="networkidle"):
                            page.click(f'.lang-btn[data-lang="{lang}"]')
                        want = "/about" if lang == "ru" else f"/{lang}/about"
                        assert urlparse(page.url).path == want, f"{page.url} after clicking {lang}"
                    else:
                        page.click(f'.lang-btn[data-lang="{lang}"]')
                    seen.append(state())
                    assert seen[-1][0] == lang, f"html lang {seen[-1][0]} after clicking {lang}"
                texts = [s[1] for s in seen[:3]]
                assert len(set(texts)) == 3, f"text did not change per language: {texts}"
                assert seen[3] == seen[0], f"back to RU gave {seen[3]} instead of {seen[0]}"
                page.context.close()

        # 5. Links
        @check("5. links: tel:+37376870870, Instagram, /about, delivery anchor")
        def _():
            page = open_menu(new_page())
            assert page.locator('a[href="tel:+37376870870"]').count() > 0, "no tel link"
            assert page.locator('a[href*="instagram.com/"]').count() > 0, "no instagram link"
            page.locator('a.visit-row[href="/about#delivery"]').click()
            page.wait_for_url("**/about#delivery")
            assert page.locator("#delivery").is_visible(), "#delivery section missing on /about"
            expect(page.locator("#delivery")).to_be_in_viewport()
            page.goto(base + "/")
            page.locator('.nav-btn[href="/about"]').click()
            page.wait_for_url("**/about")
            assert page.locator("h1").is_visible()
            page.context.close()

        # 6. Console errors and failed same-origin requests
        api_calls = set()
        for path in ("/", "/about"):
            @check(f"6. no JS/console errors and no failed same-origin requests on {path}")
            def _(path=path):
                page, problems = new_page(), []
                known = lambda url: any(k in url for k in KNOWN_ISSUES) and not KNOWN.add(f"{url} failed (known issue)")
                def on_console(m):
                    url = (m.location or {}).get("url", "")
                    if m.type == "error" and "fonts.g" not in url + m.text and not known(url) and not known(m.text):
                        problems.append(f"console: {m.text} @ {url}")
                def on_response(r):
                    if urlparse(r.url).netloc == origin:
                        if "/api/" in r.url:
                            api_calls.add(r.url)
                        if r.status >= 400 and not known(r.url):
                            problems.append(f"HTTP {r.status} {r.url}")
                def on_failed(r):
                    # ERR_ABORTED = request cancelled by the browser itself (lazy image superseded, etc.)
                    if urlparse(r.url).netloc == origin and "ERR_ABORTED" not in (r.failure or "") and not known(r.url):
                        problems.append(f"failed {r.url}: {r.failure}")
                page.on("console", on_console)
                page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
                page.on("response", on_response)
                page.on("requestfailed", on_failed)
                page.goto(base + path, wait_until="networkidle")
                page.evaluate("async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } }")
                page.wait_for_load_state("networkidle")
                assert not problems, "; ".join(problems)
                page.context.close()

        # 7. Horizontal scroll at 320px and 390px
        for path in ("/", "/#" + oysters[0]["id"], "/about"):
            @check(f"7. no horizontal scroll at 320px and 390px on {path}")
            def _(path=path):
                for width in (320, 390):
                    page = new_page({"width": width, "height": 800})
                    page.goto(base + path, wait_until="networkidle")
                    sw, cw = page.evaluate("[document.documentElement.scrollWidth, document.documentElement.clientWidth]")
                    assert sw <= cw, f"{width}px: scrollWidth {sw} > clientWidth {cw}"
                    page.context.close()

        # 8. Images on /
        @check("8. images on / load" + ("" if is_local else " via /_vercel/image"))
        def _():
            page = open_menu(new_page())
            page.evaluate("document.querySelectorAll('img[loading=lazy]').forEach(i => i.loading = 'eager')")
            # evaluate, not wait_for_function: the site's CSP forbids the eval that polling needs
            page.evaluate("() => Promise.all([...document.images].map(i => i.complete || new Promise(r => { i.onload = i.onerror = r; })))")
            imgs = page.eval_on_selector_all("main img", "els => els.map(i => [i.currentSrc || i.src, i.naturalWidth])")
            assert imgs, "no images on the page"
            broken = [s for s, w in imgs if w == 0]
            assert not broken, f"{len(broken)}/{len(imgs)} broken: {broken[:3]}"
            if not is_local:
                direct = [s for s, _ in imgs if "/_vercel/image" not in s]
                assert not direct, f"{len(direct)}/{len(imgs)} not served by /_vercel/image (optimizer fallback?): {direct[:3]}"
            page.context.close()

        # 9. Same-origin API GET endpoints seen in check 6
        @check(f"9. public API endpoints called by pages respond 200 JSON ({len(api_calls)} found)")
        def _():
            bad = []
            for url in sorted(api_calls):
                status, ctype, _ = get(url)
                if status != 200 or "json" not in ctype:
                    bad.append(f"{url}: {status} {ctype}")
            assert not bad, bad

        # 11. SEO head
        for path in ("/", "/about"):
            @check(f"11. canonical {SITE}{path} and og:image resolving 200 on {path}")
            def _(path=path):
                _, _, html = get(base + path)
                canon = re.search(r'<link rel="canonical" href="([^"]+)"', html)
                assert canon and canon.group(1) == SITE + path, f"canonical {canon and canon.group(1)}"
                og = re.search(r'<meta property="og:image" content="([^"]+)"', html)
                assert og and og.group(1).startswith(SITE + "/"), f"og:image {og and og.group(1)}"
                # Absolute prod URL: check the same path on the tested base (prod may not have it yet).
                assert get(base + urlparse(og.group(1)).path)[0] == 200, f"{og.group(1)} not served by {base}"

        @check("11. JSON-LD Restaurant and an H1 on /")
        def _():
            page = new_page()
            page.goto(base + "/", wait_until="networkidle")
            ld = page.eval_on_selector_all('script[type="application/ld+json"]', "els => els.map(e => JSON.parse(e.textContent))")
            rest = [o for o in ld if o.get("@type") == "Restaurant"]
            assert rest, f"no Restaurant JSON-LD: {ld}"
            assert rest[0].get("url") == SITE + "/" and rest[0].get("geo"), rest[0]
            h1 = page.locator("h1")
            assert h1.count() == 1 and h1.first.is_visible() and h1.first.inner_text().strip(), f"{h1.count()} h1"
            page.context.close()

        @check("11. /favicon.ico returns 200")
        def _():
            assert (s := get(base + "/favicon.ico")[0]) == 200, f"HTTP {s}"

        # 12. Mobile action bar
        for path in ("/", "/about"):
            @check(f"12. action bar on {path}: visible at 390px with 5 links, hidden at 1366px, not covering the footer")
            def _(path=path):
                page = new_page()
                page.goto(base + path, wait_until="networkidle")
                bar = page.locator(".action-bar")
                assert bar.is_visible(), "action bar hidden at 390px"
                hrefs = bar.locator("a").evaluate_all("els => els.map(a => a.getAttribute('href'))")
                assert len(hrefs) == 5, hrefs
                for want, got in zip(ACTION_BAR, hrefs):
                    ok = got.startswith(want) and len(got) > len(want) if want.endswith("text=") else got == want
                    assert ok, f"{got!r} != {want!r}"
                small = bar.locator("a").evaluate_all("els => els.filter(a => a.offsetHeight < 44 || a.offsetWidth < 44 || !a.getAttribute('aria-label')).length")
                assert not small, f"{small} links under 44px or without aria-label"
                page.evaluate("async () => { document.documentElement.style.scrollBehavior = 'auto'; for (let y = 0; y < document.body.scrollHeight; y += 400) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, document.body.scrollHeight); }")
                page.wait_for_timeout(500)
                last_bottom, bar_top = page.evaluate("""() => {
                    const els = [...document.querySelector('footer').querySelectorAll('*')].filter(e => e.offsetHeight);
                    return [Math.max(...els.map(e => e.getBoundingClientRect().bottom)), document.querySelector('.action-bar').getBoundingClientRect().top];
                }""")
                assert last_bottom <= bar_top + 0.5, f"footer content bottom {last_bottom} > bar top {bar_top}"
                page.context.close()
                page = new_page(DESKTOP)
                page.goto(base + path, wait_until="networkidle")
                assert not page.locator(".action-bar").is_visible(), "action bar visible at 1366px"
                page.context.close()

        # 13. Server-rendered menu (api/menu-page.js behind the / rewrite)
        @check("13. raw HTML of / (no JS) has every visible dish, every oyster with origin and facts, and the hydration JSON")
        def _():
            status, _, raw = get(base + "/")
            assert status == 200, f"HTTP {status}"
            text = re.sub(r"<[^>]+>", "", html.unescape(raw))
            ru = lambda v: v.get("ru") if isinstance(v, dict) else v
            want = [ru(i["name"]) for i in visible] + [o["name"] for o in oysters]
            want += [ru((o.get("origin") or {}).get("place")) for o in oysters]
            want += [re.sub(r"<[^>]+>", "", f) for o in oysters for f in ((o.get("facts") or {}).get("ru") or [])[:1]]
            missing = [w for w in want if w and w not in text]
            assert not missing, f"not in raw HTML: {missing[:5]} ({len(missing)} total)"
            cards = raw[:raw.rfind("<script")].count('class="dish-card')  # markup only, not the client's JS template
            assert cards == len(visible), f"{cards} dish cards in raw HTML, {len(visible)} visible"
            assert 'id="menu-data"' in raw, "no embedded menu JSON"
            if not is_local:
                assert "/_vercel/image?url=" in raw, "server-rendered images do not use /_vercel/image"

        @check("13. / hydrates the server-rendered menu: no second menu.json fetch, no duplicate cards, dish sheet opens")
        def _():
            page, fetched = new_page(), []
            page.on("request", lambda r: fetched.append(r.url) if r.url.endswith("/menu.json") else None)
            open_menu(page)
            assert not fetched, f"client fetched menu data again: {fetched}"
            ids = page.eval_on_selector_all("#food-cards-container .dish-card", "els => els.map(e => e.dataset.id)")
            assert len(ids) == len(set(ids)) == len(visible), f"{len(ids)} cards, {len(set(ids))} unique, {len(visible)} visible"
            assert page.locator("#menu-data").count() == 0, "menu JSON not consumed"
            page.locator("#food-cards-container .dish-card").first.click()
            expect(page.locator("#dishSheet")).to_be_visible()
            assert page.locator("#sheetName").inner_text().strip(), "dish sheet without a name"
            page.context.close()

        @check("13. fallback: R2 down -> menu and oyster pages render from data/menu.json")
        def _():
            head, body = render_menu("127.0.0.1", fail=True)
            assert head.startswith("200 "), head
            assert 'id="menu-data"' in body and "Gillardeau" in body, "menu not rendered from snapshot"
            head, body = render_menu("127.0.0.1", fail=True, fn="oyster-page", query="id=gillardeau")
            assert head.startswith("200 ") and "Gillardeau" in body, head

        if is_local:
            @check("13. fallback page (/menu = plain menu.html) still loads the menu client-side")
            def _():
                page = new_page()
                page.goto(base + "/menu", wait_until="networkidle")
                page.wait_for_selector("#food-cards-container .dish-card")
                assert page.locator("#food-cards-container .dish-card").count() == len(visible)
                page.context.close()

        # 15. /ro and /en: server-rendered homepage in that language
        hreflang_re = r'<link rel="alternate" hreflang="([\w-]+)" href="([^"]+)"'
        for lang in ("ro", "en"):
            @check(f"15. /{lang}: 200, <html lang={lang}>, self-canonical, 4 hreflang, translated H1, menu in {lang} in raw HTML")
            def _(lang=lang):
                status, _, raw = get(f"{base}/{lang}")
                assert status == 200, f"HTTP {status}"
                assert f'<html lang="{lang}">' in raw, "html lang"
                canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                assert canon and canon.group(1) == f"{SITE}/{lang}", f"canonical {canon and canon.group(1)}"
                alts = dict(re.findall(hreflang_re, raw))
                want = {"ru": SITE + "/", "ro": SITE + "/ro", "en": SITE + "/en", "x-default": SITE + "/"}
                assert alts == want, alts
                h1 = re.search(r"<h1[^>]*>([^<]+)</h1>", raw)
                assert h1 and h1.group(1) != "Устрицы и морепродукты в Кишинёве", f"h1 {h1 and h1.group(1)}"
                text = re.sub(r"<[^>]+>", "", html.unescape(raw[:raw.rfind("<script")]))
                loc = lambda v: (v.get(lang) or v.get("ru")) if isinstance(v, dict) else v
                missing = [n for n in [loc(i["name"]) for i in visible] + [loc(c["label"]) for c in cats] if n and n not in text]
                assert not missing, f"not in raw HTML: {missing[:5]}"
                assert '"lang":"' + lang + '"' in raw, "hydration JSON without lang"

        @check("15. / has the same 4 hreflang links; RO button on / switches the URL to /ro and back to / on RU")
        def _():
            raw = get(base + "/")[2]
            assert len(re.findall(hreflang_re, raw)) == 4, "hreflang on /"
            page = new_page()
            page.goto(base + "/", wait_until="networkidle")
            page.click('.lang-btn[data-lang="ro"]')
            assert urlparse(page.url).path == "/ro", page.url
            page.click('.lang-btn[data-lang="ru"]')
            assert urlparse(page.url).path == "/", page.url
            page.goto(base + "/en", wait_until="networkidle")
            assert page.evaluate("document.documentElement.lang") == "en"
            assert page.locator("#food-cards-container .dish-card").count() == len(visible)
            page.context.close()

        # 16. Oyster pages
        @check(f"16. {len(oysters)} oyster pages x RU/RO/EN: 200, name in H1, self-canonical, hreflang, valid JSON-LD; linked from /, /ro, /en")
        def _():
            bad = []
            for o in oysters:
                for prefix in ("", "/ro", "/en"):
                    path = f"{prefix}/oysters/{o['id']}"
                    status, _, raw = get(base + path)
                    h1 = re.search(r"<h1>([^<]+)</h1>", raw)
                    canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                    alts = dict(re.findall(hreflang_re, raw))
                    try:
                        [json.loads(x) for x in re.findall(r'<script type="application/ld\+json">(.*?)</script>', raw, re.S)]
                        ld_ok = True
                    except ValueError:
                        ld_ok = False
                    if status != 200 or not h1 or html.unescape(o["name"]) not in html.unescape(h1.group(1)) \
                            or not canon or canon.group(1) != SITE + path or len(alts) != 4 or not ld_ok:
                        bad.append(f"{path}: {status} h1={h1 and h1.group(1)} canon={canon and canon.group(1)} alts={len(alts)} ld={ld_ok}")
            assert not bad, bad
            for prefix in ("", "/ro", "/en"):
                home = get(base + (prefix or "/"))[2]
                unlinked = [o["id"] for o in oysters if f'href="{prefix}/oysters/{o["id"]}"' not in home]
                assert not unlinked, f"no crawlable link on {prefix or '/'} to {unlinked}"

        @check("16. oyster page: long text sections, no empty heading, unknown id -> 404")
        def _():
            raw = get(f"{base}/oysters/{oysters[0]['id']}")[2]
            heads = re.findall(r"<h2>([^<]*)</h2>\s*(?:</summary>\s*)?(</?[a-z]+)", raw)
            empty = [h for h, nxt in heads if nxt == "<h2" or nxt.startswith("</")]
            assert not empty, f"headings without content: {empty}"
            for path in ("/oysters/no-such-oyster", "/ro/oysters/no-such-oyster", "/en/oysters/no-such-oyster"):
                assert (s := get(base + path)[0]) == 404, f"{path}: HTTP {s}"

        # 17. Articles
        ARTICLE_SETS = [  # the same article in ru, ro, en
            ("/blog/dostavka-ustric-kishinev", "/ro/blog/livrare-stridii-chisinau", "/en/blog/oyster-delivery-chisinau"),
            ("/blog/kak-est-ustricy", "/ro/blog/cum-se-mananca-stridiile", "/en/blog/how-to-eat-oysters"),
            ("/blog/vino-k-ustricam", "/ro/blog/vin-la-stridii", "/en/blog/wine-with-oysters")]
        ARTICLES = [p for s in ARTICLE_SETS for p in s]
        @check("17. articles: 200, one H1, self-canonical, Article JSON-LD")
        def _():
            bad = []
            for path in ARTICLES:
                status, _, raw = get(base + path)
                canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                lang = path.split("/")[1] if path.startswith(("/ro/", "/en/")) else "ru"
                if status != 200 or raw.count("<h1") != 1 or not canon or canon.group(1) != SITE + path or '"@type":"Article"' not in raw \
                        or f'"inLanguage":"{lang}"' not in raw:
                    bad.append(f"{path}: {status}")
            assert not bad, bad

        # 17b. Service pages (events, restaurant supply)
        SERVICES = ["/ustricy-na-meropriyatie", "/ro/stridii-la-evenimente", "/en/oyster-catering",
                    "/postavki-ustric-restoranam", "/ro/furnizor-stridii-restaurante", "/en/oyster-supplier-restaurants"]
        @check("17b. service pages: 200, one H1, self-canonical, Service JSON-LD")
        def _():
            bad = []
            for path in SERVICES:
                status, _, raw = get(base + path)
                canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                if status != 200 or raw.count("<h1") != 1 or not canon or canon.group(1) != SITE + path                         or '"@type":"Service"' not in raw:
                    bad.append(f"{path}: {status}")
            assert not bad, bad

        # 17c. Wine list: disclaimer on top, no oyster links, linked from the menu in each language
        WINES = ["/wines", "/ro/wines", "/en/wines"]
        @check("17c. wine pages: 200, disclaimer, no oyster links, menu links to them")
        def _():
            bad = []
            for path, home in zip(WINES, ("/", "/ro", "/en")):
                raw = get(base + path)[2]
                if raw.count("<h1") != 1 or 'class="card gold"' not in raw.split("<h2>")[0] or "/oysters/" in raw:
                    bad.append(path)
                if f'href="{path}"' not in get(base + home)[2]:
                    bad.append(f"{home} has no link to {path}")
            assert not bad, bad

        # 17d. Seafood pages: hub + shrimp/mussels/platter, hreflang trio, hub linked from menu seafood section
        SEAFOOD = ["/moreprodukty-kishinev", "/ro/fructe-de-mare-chisinau", "/en/seafood-chisinau",
                   "/krevetki-kishinev", "/ro/creveti-chisinau", "/en/shrimp-chisinau",
                   "/midii-kishinev", "/ro/midii-chisinau", "/en/mussels-chisinau",
                   "/plato-moreproduktov", "/ro/platou-fructe-de-mare-chisinau", "/en/seafood-platter-chisinau"]
        @check("17d. seafood pages: 200, one H1, self-canonical, 3 hreflang + x-default, DB prices, menu links to hub")
        def _():
            bad = []
            for path in SEAFOOD:
                status, _, raw = get(base + path)
                canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                if status != 200 or raw.count("<h1") != 1 or not canon or canon.group(1) != SITE + path                         or raw.count('rel="alternate" hreflang=') != 4 or '"@type":"BreadcrumbList"' not in raw:
                    bad.append(f"{path}: {status}")
                if "[[" in raw or re.search(r"(см\. меню|vezi meniul|see the menu)", raw):
                    bad.append(f"{path}: unfilled price or weight")
            # prices come from the admin (DB), never from page text
            platter = next(i for i in items if i["id"] == "seafood-platter")
            if f'{platter["price"]} MDL' not in get(base + "/plato-moreproduktov")[2]:
                bad.append(f"/plato-moreproduktov lacks DB price {platter['price']} MDL")
            for hub, home in zip(SEAFOOD[:3], ("/", "/ro", "/en")):
                if f'href="{hub}"' not in get(base + home)[2]:
                    bad.append(f"{home} has no link to {hub}")
            assert not bad, bad

        # 18. Sitemap
        @check("18. every sitemap.xml URL returns 200")
        def _():
            locs = re.findall(r"<loc>([^<]+)</loc>", get(base + "/sitemap.xml")[2])
            assert len(locs) >= 3 * (2 + len(oysters)) + len(ARTICLES), f"{len(locs)} URLs"
            bad = [f"{u}: {s}" for u in locs if (s := get(base + urlparse(u).path)[0]) != 200]
            assert not bad, bad

        # 19. New pages: no horizontal scroll at 320px, action bar
        NEW_PAGES = [f"/oysters/{oysters[0]['id']}", f"/ro/oysters/{oysters[-1]['id']}", f"/en/oysters/{oysters[1]['id']}", "/ro/about", "/en/about"] + ARTICLES + SERVICES + WINES + SEAFOOD
        @check("19. no horizontal scroll at 320px on oyster pages and articles; action bar with 5 links at 390px")
        def _():
            bad = []
            for path in NEW_PAGES:
                page = new_page({"width": 320, "height": 800})
                page.goto(base + path, wait_until="networkidle")
                sw, cw = page.evaluate("[document.documentElement.scrollWidth, document.documentElement.clientWidth]")
                if sw > cw:
                    bad.append(f"{path}: scrollWidth {sw} > {cw}")
                page.context.close()
                page = new_page()
                page.goto(base + path, wait_until="networkidle")
                hrefs = page.locator(".action-bar a").evaluate_all("els => els.map(a => a.getAttribute('href'))")
                prefix = path[:3] if path.startswith(("/ro/", "/en/")) else ""
                if len(hrefs) != 5 or not page.locator(".action-bar").is_visible() or hrefs[0] != ACTION_BAR[0] or hrefs[4] != prefix + ACTION_BAR[4]:
                    bad.append(f"{path}: action bar {hrefs}")
                page.context.close()
            assert not bad, bad

        # 20. RO/EN pages: server-rendered in their language, full hreflang set, no Russian text leaking
        ALT_SETS = [("/about", "/ro/about", "/en/about")] + ARTICLE_SETS + \
            [(f"/oysters/{o['id']}", f"/ro/oysters/{o['id']}", f"/en/oysters/{o['id']}") for o in oysters]
        @check(f"20. {2 * len(ALT_SETS)} RO/EN pages (about, articles, oysters): 200, html lang, self-canonical, hreflang ru/ro/en/x-default, one H1, no Cyrillic in visible text")
        def _():
            bad = []
            for ru, ro, en in ALT_SETS:
                want = {"ru": SITE + ru, "ro": SITE + ro, "en": SITE + en, "x-default": SITE + ru}
                for lang, path in (("ro", ro), ("en", en)):
                    status, _, raw = get(base + path)
                    canon = re.search(r'<link rel="canonical" href="([^"]+)"', raw)
                    alts = dict(re.findall(hreflang_re, raw))
                    # visible text: no head/scripts/styles/comments, no RU/RO/EN switcher, no tags/attributes
                    body = re.sub(r"<(script|style)\b.*?</\1>|<!--.*?-->|<div class=\"lang-switch\".*?</div>", " ", raw[raw.find("<body"):], flags=re.S)
                    cyr = re.findall(r"\S*[\u0400-\u04FF]+\S*", html.unescape(re.sub(r"<[^>]+>", " ", body)))
                    problems = [f"HTTP {status}"] if status != 200 else []
                    problems += [] if f'<html lang="{lang}">' in raw else ["html lang"]
                    problems += [] if canon and canon.group(1) == SITE + path else [f"canonical {canon and canon.group(1)}"]
                    problems += [] if alts == want else [f"hreflang {alts}"]
                    problems += [] if len(re.findall(r"<h1[\s>]", raw)) == 1 else ["H1 count"]
                    problems += [f"Cyrillic {cyr[:3]}"] if cyr else []
                    if problems:
                        bad.append(f"{path}: {', '.join(problems)}")
            assert not bad, bad

        # 10. SEO facts (recorded) + 14. throttled mobile timings: CLS < 0.1 on / and /about, LCP on / <= 3000 ms
        baseline = {}
        for path in ("/", "/about", NEW_PAGES[0], ARTICLES[1], "/en/about", NEW_PAGES[2]):
            page = new_page()
            page.goto(base + path, wait_until="networkidle")
            baseline[path] = page.evaluate("""() => {
                const m = s => document.querySelector(s);
                const types = [];
                document.querySelectorAll('script[type="application/ld+json"]').forEach(s => {
                    try { [].concat(JSON.parse(s.textContent)).forEach(o => types.push(...[].concat(o['@type'] || []), ...[].concat(o['@graph'] || []).map(g => g['@type']))); }
                    catch { types.push('INVALID_JSON'); }
                });
                return {
                    title: document.title,
                    description: m('meta[name=description]')?.content ?? null,
                    canonical: m('link[rel=canonical]')?.href ?? null,
                    h1: m('h1')?.textContent.trim() ?? null,
                    hreflang_count: document.querySelectorAll('link[rel=alternate][hreflang]').length,
                    jsonld_types: types,
                    og_image: !!m('meta[property="og:image"]')?.content,
                    html_lang: document.documentElement.lang,
                };
            }""")
            page.context.close()
            runs = []
            for _ in range(3):
                page = new_page()
                page.add_init_script("""
                    window.__perf = {cls: 0};
                    new PerformanceObserver(l => l.getEntries().forEach(e => { if (e.name === 'first-contentful-paint') __perf.fcp = e.startTime; })).observe({type: 'paint', buffered: true});
                    new PerformanceObserver(l => l.getEntries().forEach(e => { __perf.lcp = e.startTime; })).observe({type: 'largest-contentful-paint', buffered: true});
                    new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) __perf.cls += e.value; })).observe({type: 'layout-shift', buffered: true});
                """)
                cdp = page.context.new_cdp_session(page)
                cdp.send("Network.enable")
                cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
                cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 150,
                         "downloadThroughput": 1.6 * 1024 * 1024 / 8, "uploadThroughput": 750 * 1024 / 8})
                cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
                page.goto(base + path, wait_until="networkidle", timeout=90000)
                page.wait_for_timeout(2000)
                runs.append(page.evaluate("__perf"))
                page.context.close()
            worst = {k: round(max(r.get(k, 0) for r in runs), 3 if k == "cls" else None) for k in ("fcp", "lcp", "cls")}
            baseline[path]["mobile_throttled_max_of_3"] = worst

            @check(f"14. throttled 390px, max of 3 runs on {path}: CLS < 0.1" + ("" if is_local or path != "/" else ", LCP <= 3000 ms"))
            def _(path=path, worst=worst):
                assert worst["cls"] < 0.1, f"CLS {worst['cls']} ({worst})"
                # Locally / runs node + R2 fetch on every request (no edge cache, no image optimizer): LCP is not meaningful.
                if path == "/" and not is_local:
                    assert worst["lcp"] <= 3000, f"LCP {worst['lcp']} ms ({worst})"
        browser.close()

    print("\nSEO facts and throttled timings (CLS/LCP asserted in check 14):")
    print(json.dumps(baseline, ensure_ascii=False, indent=2))
    if KNOWN:
        print("\nKnown issues (not failed):\n  " + "\n  ".join(sorted(KNOWN)))
    failed = [r for r in RESULTS if not r[1]]
    print(f"\nSUMMARY: {len(RESULTS) - len(failed)}/{len(RESULTS)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
