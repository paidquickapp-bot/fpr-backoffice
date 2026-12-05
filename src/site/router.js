// Serves the public website when the request is for freepropertyreview.com (or www).
// The same app keeps serving the back office on office.freepropertyreview.com / fpr-backoffice.onrender.com.
// Preview the website from the back-office address with ?site=1 (turn off with ?site=0).
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { db } = require('../db');
const R = require('./render');
const { IMAGES } = require('./content/data');

const IMG_DIR = path.join(config.dataDir, 'site-img');
fs.mkdirSync(IMG_DIR, { recursive: true });

// Copy the photos off REI Reply's file host onto our own disk (once).
async function cacheImages() {
  for (const [name, url] of Object.entries(IMAGES)) {
    const file = path.join(IMG_DIR, name);
    if (fs.existsSync(file)) continue;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (r.ok) { fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); console.log('Saved site image', name); }
    } catch (e) { console.error('Could not copy site image', name, e.message); }
  }
}

const cookie = (req, name) => (req.get('cookie') || '').split(/;\s*/).map(c => c.split('=')).find(([k]) => k === name)?.[1];
function isSite(req) {
  const host = (req.hostname || '').toLowerCase();
  if (config.siteHosts.includes(host)) return true;
  return cookie(req, 'fpr_site') === '1';
}

function router() {
  const r = express.Router();
  const banner = '<div style="background:#B42318;color:#fff;text-align:center;padding:8px;font:600 14px Inter,sans-serif">Preview of the new website · <a style="color:#fff" href="/?site=0">Back to the back office</a></div>';
  const send = (res, html, code = 200) => {
    const preview = !config.siteHosts.includes((res.req.hostname || '').toLowerCase());
    return res.status(code).set('Cache-Control', preview ? 'no-store' : 'public, max-age=300').type('html').send(preview ? html.replace('<body>', '<body>' + banner) : html);
  };

  // Preview switch (works on any host).
  r.get('/', (req, res, next) => {
    if (req.query.site === '1') { res.set('Set-Cookie', 'fpr_site=1; Path=/; Max-Age=86400; SameSite=Lax'); return send(res, R.home()); }
    if (req.query.site === '0') { res.set('Set-Cookie', 'fpr_site=; Path=/; Max-Age=0'); return res.redirect('/'); }
    next();
  });

  // Images and site files are public on every host.
  r.use('/site-assets', express.static(path.join(__dirname, 'assets'), { maxAge: '7d' }));
  r.get('/img/:name', async (req, res) => {
    const name = path.basename(req.params.name);
    const bundled = path.join(__dirname, 'assets', 'img', name);
    if (fs.existsSync(bundled)) return res.set('Cache-Control', 'public, max-age=604800').sendFile(bundled);
    const file = path.join(IMG_DIR, name);
    if (!fs.existsSync(file) && IMAGES[name]) await cacheImages();
    if (!fs.existsSync(file)) return IMAGES[name] ? res.redirect(IMAGES[name]) : res.status(404).end();
    res.set('Cache-Control', 'public, max-age=604800').sendFile(file);
  });
  // Booking link used in texts and emails (works on any host so links never break).
  r.get('/book/:token', (req, res) => {
    const lead = db.prepare('SELECT * FROM leads WHERE token=?').get(String(req.params.token).slice(0, 64));
    if (!lead) return send(res, R.notFound(), 404);
    send(res.set('Cache-Control', 'no-store'), R.bookPage(lead, require('../crm').spreadSlots(10)));
  });

  // Everything below only on the website host.
  r.use((req, res, next) => (isSite(req) && !req.path.startsWith('/api/') ? next() : next('router')));
  r.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nAllow: /\nDisallow: /book/\nSitemap: ${config.siteUrl}/sitemap.xml\n`));
  r.get('/sitemap.xml', (req, res) => res.type('application/xml').send(R.sitemap()));
  r.get('/', (req, res) => send(res, R.home()));
  r.get('/stories', (req, res) => send(res, R.stories()));
  r.get('/about-william', (req, res) => send(res, R.about()));
  r.get('/blog', (req, res) => send(res, R.blogIndex()));
  r.get('/blog/:slug', (req, res) => { const p = R.posts().find(x => x.slug === req.params.slug); p ? send(res, R.blogPost(p)) : send(res, R.notFound(), 404); });
  r.get('/property-solutions-guide', (req, res) => send(res, R.guide()));
  r.get('/privacy-policy', (req, res) => send(res, R.legal('privacy')));
  r.get('/terms-and-conditions', (req, res) => send(res, R.legal('terms')));
  r.get('/text-signup', (req, res) => send(res, R.textSignup()));
  r.get('/terms-of-use', (req, res) => res.redirect(301, '/terms-and-conditions'));
  for (const p of R.problems) r.get('/' + p.slug, (req, res) => send(res, R.problemPage(p)));
  // Old REI Reply style addresses with a trailing slash
  r.get(/^\/(.+)\/$/, (req, res) => res.redirect(301, '/' + req.params[0]));
  r.use((req, res) => send(res, R.notFound(), 404));
  return r;
}

module.exports = { router, cacheImages, isSite };
