// Builds the finished website into dist/ from the prototype in site/.
//
// Every page is rendered once in headless Chrome and saved as its own file (dist/<page>/index.html),
// so visitors get a complete page straight away, each page has its own address, and there is no
// review toolbar or annotation tags. The design-tool engine then takes over quietly in the
// background to run the forms, filters and menus. The prototype stays at prototype.html.
//
//   node scripts/build-site.mjs            build dist/
//   node scripts/build-site.mjs --serve    build, then serve dist/ at http://localhost:8091/website/
//   node scripts/build-site.mjs --serve-only
//
// Settings (environment): SITE_BASE (default /website/), SITE_URL, CHROME (path to Chrome or Edge).
import { readFileSync, writeFileSync, existsSync, rmSync, cpSync, mkdirSync, readdirSync, statSync, mkdtempSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const DIST = join(ROOT, 'dist');
const BASE = process.env.SITE_BASE || '/website/';
const SITE_URL = (process.env.SITE_URL || 'https://rccgchristchurch.github.io/website/').replace(/\/?$/, '/');
const PORT = Number(process.env.PORT || 8091);
const args = process.argv.slice(2);

// Page key (as used in the prototype) and the title shown in the browser tab.
const PAGES = [
  ['home', 'RCCG Christ Church Edmonton'], ['visit', 'Plan Your Visit'], ['about', 'About Us'],
  ['story', 'Our Story'], ['values', 'Our Values'], ['priorities', 'Our Priorities'],
  ['worship', 'Worship and Services'], ['fellowships', 'House Fellowships'], ['ministries', 'Ministries'],
  ['genesis', 'Genesis Church'], ['discovery', 'Discovery Centre'], ['lighthouse', 'Lighthouse Christ Church'],
  ['men', 'Men of Impact'], ['women', 'Women of Zion'], ['seniors', 'Christ Church Seniors'],
  ['couples', 'Couples'], ['units', 'Church Units'], ['events', 'Events'], ['event', 'Couples Retreat'],
  ['watch', 'Watch Online'], ['give', 'Give'], ['connect', 'Connect'], ['prayer', 'Prayer Request'],
  ['membership', 'Membership'], ['business', 'Christian Business Directory'], ['search', 'Search'],
  ['privacy', 'Privacy'], ['accessibility', 'Accessibility'], ['consent', 'Photo and Streaming Notice'],
  ['notfound', 'Page Not Found'],
];
const fileFor = (key) => key === 'home' ? 'index.html' : key === 'notfound' ? '404.html' : key + '/index.html';
const urlFor = (key) => SITE_URL + (key === 'home' ? '' : key + '/');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain', '.ics': 'text/calendar',
  '.woff2': 'font/woff2', '.pdf': 'application/pdf' };

function serve(dir, port) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (!p.startsWith(BASE)) { res.writeHead(302, { Location: BASE }); return res.end(); }
      p = join(dir, p.slice(BASE.length));
      if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
      if (!existsSync(p)) { p = join(dir, '404.html'); res.statusCode = 404; if (!existsSync(p)) return res.end('Not found'); }
      res.setHeader('Content-Type', MIME[extname(p).toLowerCase()] || 'application/octet-stream');
      res.end(readFileSync(p));
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function findChrome() {
  const c = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const hit = c.find((p) => p && existsSync(p));
  if (!hit) throw new Error('Chrome or Edge not found; set CHROME to its path');
  return hit;
}

// ---------- split the prototype into its parts ----------
const proto = readFileSync(join(SITE, 'index.html'), 'utf8');
const between = (s, a, b) => { const i = s.indexOf(a); const j = s.indexOf(b, i + a.length); if (i < 0 || j < 0) throw new Error('missing ' + a); return s.slice(i + a.length, j); };
const TEMPLATE = between(proto, '<x-dc>', '</x-dc>');
const LOGIC = proto.match(/<script type="text\/x-dc" data-dc-script[\s\S]*?<\/script>/)[0];
const RESOURCES = proto.match(/<script>\/\* Serve React and Babel[\s\S]*?<\/script>/)[0];
const TAIL = [...proto.slice(proto.indexOf(LOGIC) + LOGIC.length).matchAll(/<script src="[^"]+"[^>]*><\/script>/g)].map((m) => m[0]).join('\n');
const ROBOTS = (proto.match(/<meta name="robots"[^>]*>/) || [''])[0];
const DEFAULT_DESC = (proto.match(/<meta name="description" content="([^"]*)"/) || [, ''])[1];
const OG_IMAGE = SITE_URL + 'assets/photos/hero-congregation.jpg';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Shown until the engine has drawn the same page, then swapped for it (same look, now interactive).
const SITE_CSS = `<style>
html:not(.cce-live) #dc-root{display:none}
body{background:#F5F2EC!important}
@media (min-width:900px){.cce-hm{display:none!important}}
@media (max-width:899.98px){.cce-hd{display:none!important}}
</style>`;

// Waits until the engine has drawn the page (header, main and footer present, feeds loaded, DOM quiet),
// then either swaps it in (live site) or hands the drawn page to the build (prerender).
const READY_JS = `<script>(function(){
  var S = window.CCE_SITE, feeds = false, of = window.fetch;
  window.fetch = function (u) { var p = of.apply(this, arguments);
    if (String(u).indexOf('data/feeds.json') !== -1) p.then(function (r) { return r.clone().text(); }).catch(function () {}).then(function () { feeds = true; });
    return p; };
  var t0 = Date.now(), last = Date.now(), mo = new MutationObserver(function () { last = Date.now(); });
  (function wait() {
    var root = document.getElementById('dc-root');
    if (!root) return setTimeout(wait, 30);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    (function poll() {
      var ok = root.querySelector('header') && root.querySelector('main') && root.querySelector('footer') && feeds && Date.now() - last > 250;
      if (ok) return done(root);
      if (Date.now() - t0 > 15000) return S.prerender ? done(root) : null;
      setTimeout(poll, 50);
    })();
  })();
  function done(root) {
    mo.disconnect();
    if (!S.prerender) { var st = document.getElementById('cce-static'); if (st) st.remove(); document.documentElement.classList.add('cce-live'); return; }
    var c = root.cloneNode(true);
    c.querySelectorAll('[data-ann]').forEach(function (e) { e.remove(); });
    c.querySelectorAll('[data-dc-tpl]').forEach(function (e) { e.removeAttribute('data-dc-tpl'); });
    var head = [], seen = false;
    [].forEach.call(document.head.children, function (e) {
      if (e.name === 'cce-head-mark') { seen = true; return; }
      if (seen && (e.tagName === 'STYLE' || (e.tagName === 'LINK' && e.rel === 'stylesheet'))) { var x = e.cloneNode(true); x.removeAttribute('data-dc-tpl'); head.push(x.outerHTML); }
    });
    var out = document.createElement('script'); out.type = 'application/json'; out.id = 'cce-out';
    out.textContent = JSON.stringify({ html: c.innerHTML, head: head.join('\\n') }).replace(/</g, '\\\\u003c');
    document.body.appendChild(out);
  }
})();</script>`;

function page({ key, title, desc, staticHtml = '', headExtra = '', prerender = false }) {
  const fullTitle = key === 'home' ? title : title + ' | RCCG Christ Church Edmonton';
  const site = `<script>(function(){var q=new URLSearchParams(location.search),i={page:${JSON.stringify(key)}};` +
    `if(q.get('form'))i.form=q.get('form');if(q.get('join')){i.form='Join a Ministry';i.joinFor=q.get('join');}if(q.get('q'))i.q=q.get('q');` +
    `window.CCE_SITE={page:${JSON.stringify(key)},base:${JSON.stringify(BASE)},initial:i,prerender:${prerender}};` +
    (key === 'home' && !prerender ? `var h=location.hash.slice(1);if(/^[a-z]+$/.test(h)&&${JSON.stringify(PAGES.map((p) => p[0]))}.indexOf(h)>0)location.replace(${JSON.stringify(BASE)}+h+'/');` : '') +
    `})();</script>`;
  return `<!DOCTYPE html>
<html lang="en"${prerender ? ' class="cce-live"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${BASE}">
${ROBOTS}
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc || DEFAULT_DESC)}">
<link rel="canonical" href="${urlFor(key)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="RCCG Christ Church Edmonton">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(desc || DEFAULT_DESC)}">
<meta property="og:image" content="${OG_IMAGE}">
<meta property="og:url" content="${urlFor(key)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#042F48">
${site}
<script src="./site-config.js"></script>
${RESOURCES}
<script src="./support.js"></script>
${headExtra}
${SITE_CSS}
<meta name="cce-head-mark">
</head>
<body>
${prerender ? '' : `<div id="cce-static">${staticHtml}</div>\n`}<template id="cce-tpl">${TEMPLATE}</template>
<x-dc></x-dc>
<script>(function(){var x=document.querySelector('x-dc'),t=document.getElementById('cce-tpl');Object.defineProperty(x,'innerHTML',{get:function(){return t.innerHTML;}});})();</script>
${LOGIC}
${READY_JS}
${prerender ? '' : TAIL}
</body>
</html>
`;
}

function chromeDump(chrome, url) {
  const profile = mkdtempSync(join(tmpdir(), 'cce-chrome-'));
  return new Promise((resolve) => {
    // GitHub's Ubuntu runners block Chrome's sandbox; the pages rendered are our own.
    const sandbox = process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : [];
    execFile(chrome, [...sandbox, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
      '--window-size=1440,900', `--user-data-dir=${profile}`, '--virtual-time-budget=25000', '--dump-dom', url],
      { maxBuffer: 128 * 1024 * 1024, timeout: 120000 }, (err, stdout) => {
        try { rmSync(profile, { recursive: true, force: true }); } catch {}
        resolve(err && !stdout ? '' : stdout);
      });
  });
}

function describe(html) {
  const main = html.slice(Math.max(0, html.indexOf('<main')));
  for (const m of main.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)) {
    const t = m[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
    if (t.length >= 60) return t.length > 160 ? t.slice(0, 157).replace(/\s+\S*$/, '') + '...' : t;
  }
  return '';
}

async function build() {
  const started = Date.now();
  rmSync(DIST, { recursive: true, force: true });
  cpSync(SITE, DIST, { recursive: true });
  writeFileSync(join(DIST, 'prototype.html'), proto);              // the prototype, unchanged, for reviewers

  // Old Wix addresses: send each to its new page (folders that match a page name become that page).
  const keys = new Set(PAGES.map((p) => p[0]));
  for (const d of readdirSync(SITE)) {
    const f = join(SITE, d, 'index.html');
    if (!existsSync(f)) continue;
    const m = readFileSync(f, 'utf8').match(/setItem\("cce\.page","([a-z]+)"\)/);
    if (!m) continue;
    rmSync(join(DIST, d), { recursive: true, force: true });
    if (keys.has(d)) continue;
    const to = BASE + (m[1] === 'home' ? '' : m[1] + '/');
    mkdirSync(join(DIST, d), { recursive: true });
    writeFileSync(join(DIST, d, 'index.html'), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Page moved</title><meta name="robots" content="noindex"><link rel="canonical" href="${SITE_URL}${m[1] === 'home' ? '' : m[1] + '/'}"><meta http-equiv="refresh" content="0;url=${to}"><script>location.replace(${JSON.stringify(to)})</script></head><body><p>This page has moved. <a href="${to}">Continue to the new page</a>.</p></body></html>\n`);
  }

  for (const [key, title] of PAGES) writeFileSync(join(DIST, `__render-${key}.html`), page({ key, title, prerender: true }));
  const server = await serve(DIST, 0);           // any free port
  const renderPort = server.address().port;
  const chrome = findChrome();
  const results = {};
  const queue = PAGES.slice();
  const failed = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const [key] = queue.shift();
      let out = null;
      for (let attempt = 0; attempt < 2 && !out; attempt++) {
        const dom = await chromeDump(chrome, `http://127.0.0.1:${renderPort}${BASE}__render-${key}.html`);
        const m = dom.match(/<script type="application\/json" id="cce-out">([\s\S]*?)<\/script>/);
        if (m) { try { out = JSON.parse(m[1]); } catch {} }
      }
      if (out && out.html.includes('<main') && out.html.includes('<footer')) results[key] = out;
      else failed.push(key);
      console.log((results[key] ? 'rendered ' : 'FAILED   ') + key);
    }
  }));
  server.close();
  for (const [key] of PAGES) rmSync(join(DIST, `__render-${key}.html`), { force: true });
  if (failed.length) throw new Error('could not render: ' + failed.join(', '));

  for (const [key, title] of PAGES) {
    const r = results[key];
    const file = join(DIST, fileFor(key));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page({ key, title, desc: describe(r.html), staticHtml: r.html, headExtra: r.head }));
  }
  const listed = PAGES.filter(([k]) => !['notfound', 'search'].includes(k));
  writeFileSync(join(DIST, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    listed.map(([k]) => `  <url><loc>${urlFor(k)}</loc></url>`).join('\n') + '\n</urlset>\n');
  writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n`);
  console.log(`built ${PAGES.length} pages into dist/ in ${Math.round((Date.now() - started) / 1000)} s`);
}

if (!args.includes('--serve-only')) await build();
if (args.includes('--serve') || args.includes('--serve-only')) {
  await serve(DIST, PORT);
  console.log(`serving dist/ at http://localhost:${PORT}${BASE}`);
}
