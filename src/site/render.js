// HTML for the public freepropertyreview.com site. Server-rendered so Google sees every word.
const fs = require('fs');
const path = require('path');
const problems = require('./content/problems');
const { PHONE, phoneDigits, STORIES, OPTIONS, SOLVER, AREAS, DISCLOSURE } = require('./content/data');

const SITE = 'https://freepropertyreview.com';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ASSET_V = Date.now().toString(36);

// ---------- blog ----------
const BLOG_DIR = path.join(__dirname, 'content', 'blog');
function loadPosts() {
  return fs.readdirSync(BLOG_DIR).filter(f => f.endsWith('.md')).map(f => {
    const raw = fs.readFileSync(path.join(BLOG_DIR, f), 'utf8');
    const [head, ...rest] = raw.split(/\n---\n/);
    const meta = {};
    for (const line of head.split('\n')) { const m = line.match(/^(\w+):\s*(.*)$/); if (m) meta[m[1]] = m[2]; }
    return { slug: f.replace(/\.md$/, ''), ...meta, read: Number(meta.read || 5), body: rest.join('\n---\n').trim() };
  }).sort((a, b) => b.date.localeCompare(a.date));
}
// Posts written in the back office are kept in the database (they override a file post with the same address).
function dbPosts() {
  try {
    const { db } = require('../db');
    db.exec("CREATE TABLE IF NOT EXISTS site_posts (slug TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT DEFAULT 'Options & Education', date TEXT NOT NULL, read INTEGER DEFAULT 5, desc TEXT DEFAULT '', cta TEXT DEFAULT '', body TEXT NOT NULL, published INTEGER DEFAULT 1, updated_at TEXT DEFAULT (datetime('now')))");
    return db.prepare('SELECT * FROM site_posts WHERE published=1').all();
  } catch { return []; }
}
function allPosts() {
  const files = loadPosts(), extra = dbPosts();
  const bySlug = new Map(files.map(p => [p.slug, p]));
  for (const p of extra) bySlug.set(p.slug, { ...p, read: Number(p.read || 5), fromDb: true });
  return [...bySlug.values()].sort((a, b) => b.date.localeCompare(a.date));
}
let POSTS = allPosts();
const reloadPosts = () => { POSTS = allPosts(); return POSTS; };
const fmtDate = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function md(text) {
  const out = []; let list = null;
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const flush = () => { if (list) { out.push('<ul>' + list.map(li => `<li>${inline(li)}</li>`).join('') + '</ul>'); list = null; } };
  for (const block of text.split(/\n\s*\n/)) {
    for (const line of block.split('\n')) {
      if (/^- /.test(line)) { (list = list || []).push(line.slice(2)); continue; }
      flush();
      if (/^### /.test(line)) out.push(`<h3>${inline(line.slice(4))}</h3>`);
      else if (/^## /.test(line)) out.push(`<h2>${inline(line.slice(3))}</h2>`);
      else if (/^> /.test(line)) out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    flush();
  }
  return out.join('\n');
}

// ---------- shared pieces ----------
const tel = `tel:${phoneDigits()}`;
function head({ title, desc, url, type = 'website', schema }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="msvalidate.01" content="881C0DE0D1DEB84B3567400CF116860F">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${url}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Free Property Review">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/img/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/img/logo.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/site-assets/site.css?v=${ASSET_V}">
<script type="application/ld+json">${JSON.stringify(schema || {
    '@context': 'https://schema.org', '@type': 'RealEstateAgent', name: 'Free Property Review', url: SITE, telephone: PHONE,
    image: SITE + '/img/og.png', areaServed: ['Jacksonville, FL', 'Duval County', 'Clay County', 'St. Johns County', 'Nassau County'],
    address: { '@type': 'PostalAddress', addressLocality: 'Jacksonville', addressRegion: 'FL', addressCountry: 'US' }
  }).replace(/</g, '\\u003c')}</script>
</head>`;
}

function header(active = '') {
  const nav = [['/', 'Home'], ['/vacant-house', 'Vacant'], ['/house-needs-repairs', 'Repairs'], ['/inherited-house', 'Inherited'], ['/behind-on-mortgage', 'Behind on Mortgage'], ['/keep-my-house', 'Keep My House']];
  return `<a class="skip" href="#main">Skip to content</a>
<div class="topline"><div class="wrap"><a href="/about-william">About William</a><a href="/blog">Blog</a><a href="/property-solutions-guide">Free Guide</a><a href="${tel}">☎ ${esc(PHONE)}</a></div></div>
<header class="site-head"><div class="wrap">
  <a class="logo" href="/" aria-label="Free Property Review home"><img src="/img/logo.png" alt="Free Property Review logo" width="150" height="80"></a>
  <button class="menu-btn" type="button" aria-expanded="false" aria-controls="mainnav">Menu</button>
  <nav id="mainnav" aria-label="Main">${nav.map(([h, t]) => `<a href="${h}"${active === h ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
  <a class="btn btn-gold btn-sm" href="/#solver">Free Property Review</a>
</div></header>`;
}

function footer() {
  const col = (t, links) => `<div><h4>${t}</h4>${links.map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}</div>`;
  return `<footer class="site-foot"><div class="wrap">
  <div class="foot-grid">
    <div class="foot-brand"><img src="/img/logo.png" alt="" width="140" height="75"><p>Tell us what's happening with your property. We'll explore the possible paths that may fit your situation and goals — Quick Cash Sale, Repair Funding, Repair &amp; Profit Partnership, or listing it on the MLS for Jacksonville homeowners.</p></div>
    ${col('Problem Pages', [['/vacant-house', 'Vacant House'], ['/house-needs-repairs', 'Major Repairs'], ['/inherited-house', 'Inherited House'], ['/behind-on-mortgage', 'Behind on Mortgage']])}
    ${col('More Options', [['/cant-afford-home-repairs', "Can't Afford Repairs"], ['/problem-tenant', 'Problem Tenant'], ['/code-violations', 'Code Violations'], ['/keep-my-house', 'Keep My House'], ['/property-tax-problems', 'Property Tax Problems'], ['/need-to-sell-fast', 'Need to Sell Quickly']])}
    ${col('More Situations', [['/sell-house-as-is', 'Sell House As-Is'], ['/divorce', 'Divorce &amp; Property'], ['/relocation', 'Relocation'], ['/fire-damage', 'Fire Damage'], ['/water-damage', 'Water Damage'], ['/out-of-state-owner', 'Out-of-State Owner']])}
    ${col('Free Property Review', [['/blog', 'Property Solutions Blog'], ['/about-william', 'About William'], ['/property-solutions-guide', 'Free Solutions Guide'], [tel, esc(PHONE)]])}
  </div>
  <div class="foot-legal">
    <p>© ${new Date().getFullYear()} Free Property Review · Jacksonville, FL · All property reviews are free with no obligation. <a href="/text-signup">Text Updates</a> · <a href="/privacy-policy">Privacy Policy</a> · <a href="/terms-and-conditions">Terms &amp; Conditions</a></p>
    <p><strong>William Wallace, REALTOR® | Dalton Wade Realty | ${esc(PHONE)}</strong></p>
    <p>${esc(DISCLOSURE)}</p>
  </div>
</div></footer>
<div id="chat-root"></div>
<script src="/site-assets/site.js?v=${ASSET_V}" defer></script>
</body></html>`;
}

const page = (meta, body, active) => `${head(meta)}\n<body>\n${header(active)}\n<main id="main">\n${body}\n</main>\n${footer()}`;
const cta = (label = 'Start My Free Property Review', href = '#solver') => `<a class="btn btn-gold" href="${href}">${esc(label)} →</a>`;
const sectionHead = (title, sub) => `<div class="sec-head"><span class="rule"></span><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>`;

function storyCard(id) {
  const s = STORIES[id]; if (!s) return '';
  return `<article class="story">
    <span class="tag">${esc(s.tag)}</span>
    <h3>${esc(s.title)}</h3>
    ${s.place ? `<p class="place">${esc(s.place)}</p>` : ''}
    ${s.photos ? `<div class="ba"><figure><img src="/img/wilder-before.jpg" alt="7363 Wilder Ave before renovation" loading="lazy"><figcaption>Before</figcaption></figure><figure><img src="/img/wilder-after.jpg" alt="7363 Wilder Ave after renovation" loading="lazy"><figcaption>After</figcaption></figure></div>` : ''}
    <blockquote>“${esc(s.quote)}”</blockquote>
    <p class="by">— ${esc(s.by)}</p>
    ${s.chips ? `<ul class="chips">${s.chips.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${s.note ? `<p class="small">${esc(s.note)}</p>` : ''}
  </article>`;
}
const storiesNote = `<p class="small center">Seller stories shared with permission; names withheld. Every situation is different and results vary. William Wallace | Dalton Wade Realty | ${esc(PHONE)}</p>`;

function solverBlock(title = 'The Property Problem Solver', sub = 'Answer a few questions and see possible solutions for your situation — 24/7. No obligation, no pressure to sell.', preset = '') {
  const data = { problems: problems.map(p => ({ key: p.key, label: p.label, blurb: p.blurb })), ...SOLVER, options: OPTIONS, preset };
  return `<section class="solver-sec" id="solver"><div class="wrap narrow">
    ${sectionHead(title, sub)}
    <div class="solver card" data-solver>
      <noscript><p>The Property Problem Solver needs JavaScript. You can also call or text <a href="${tel}">${esc(PHONE)}</a>.</p></noscript>
    </div>
    <script type="application/json" id="solver-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  </div></section>`;
}

function guideCta() {
  return `<section class="band"><div class="wrap narrow center">
    <h2>Not Ready for a Full Review Yet?</h2>
    <p>Get the free <strong>Property Solutions Guide</strong> — the three options most investors won't tell you about, explained simply. Emailed to you in minutes. No phone number required, no obligation.</p>
    <a class="btn btn-gold" href="/property-solutions-guide">Get the Free Guide</a>
  </div></section>`;
}

function postCard(p, featured = false) {
  return `<a class="post-card${featured ? ' featured' : ''}" href="/blog/${p.slug}">
    <span class="tag">${featured ? 'Featured · ' : ''}${esc(p.category)}</span>
    <strong>${esc(p.title)}</strong>
    <span class="excerpt">${esc(p.desc)}</span>
    <span class="meta">${featured ? 'William · ' : ''}${fmtDate(p.date)} · ${p.read} min read</span>
  </a>`;
}

const problemLinks = () => `<div class="problem-grid">${problems.map(p => `<a href="/${p.slug}">${esc(p.label)}</a>`).join('')}</div>`;

// ---------- pages ----------
function home() {
  const body = `
<section class="hero"><div class="wrap hero-grid">
  <div>
    <h1>Selling isn't your <span class="gold">only option.</span></h1>
    <p class="lead">Vacant, inherited, behind on payments, or need repairs you can't afford? Tell me what's going on and I'll show you every path, side by side.</p>
    <ul class="pills">${['Quick cash sale', 'Repair funding', 'Repair & profit partnership', 'List on the MLS', 'Keep your house'].map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="row">${cta('Start my free Property Review')}<a class="btn btn-ghost" href="/property-solutions-guide">Just looking? Get the free guide</a></div>
    <ul class="trust"><li>Free · no obligation</li><li>3 minutes online</li><li>A real person reviews it</li></ul>
  </div>
  <figure class="hero-photo"><div class="ba"><figure><img src="/img/wilder-before.jpg" alt="7363 Wilder Ave before renovation"><figcaption>Before</figcaption></figure><figure><img src="/img/wilder-after.jpg" alt="7363 Wilder Ave after renovation"><figcaption>After</figcaption></figure></div>
  <figcaption>7363 Wilder Ave, Jacksonville: rehabbed and now renting (real photos)</figcaption></figure>
</div></section>

<section class="sec"><div class="wrap">
  ${sectionHead('Real People. Real Solutions.', 'We listen. We review. We solve. You move forward.')}
  <div class="story-grid">${['s1', 's2', 's3', 'wilder'].map(storyCard).join('')}</div>
  <div class="center">${cta()}</div>
  ${storiesNote}
</div></section>

<section class="sec alt"><div class="wrap">
  ${sectionHead('Five Ways We Can Help', `The right path depends on your property, your equity, and your goals. Here are all five — and William will tell you honestly which one fits. <a href="/about-william">Learn more about William →</a>`)}
  <div class="ways">${OPTIONS.map((o, i) => `<div class="way"><span class="num">0${i + 1}</span><h3>${esc(o.name)}</h3><p>${esc(o.short)}</p></div>`).join('')}</div>
  <p class="small center">William may buy your property as a principal investor or represent you as a licensed agent with Dalton Wade Realty. He'll always tell you which, in writing.</p>
</div></section>

<section class="sec"><div class="wrap">
  ${sectionHead('What Problem Are You Having With Your Property?', 'Choose your situation below to see solutions — or start the free Property Problem Solver for a personalized report.')}
  ${problemLinks()}
</div></section>

<section class="sec alt"><div class="wrap">
  ${sectionHead('How It Works', 'From "I have a property problem" to "I know my options" in three simple steps.')}
  <div class="how-grid">
  <ol class="steps steps-v">
    <li data-fix="0.2"><span class="num">01</span><h3>Tell us what's going on</h3><p>Pick your property problem and answer a few quick questions about the house, your equity, and your goals. Takes about 3 minutes — no account, no obligation.</p></li>
    <li data-fix="0.6"><span class="num">02</span><h3>See your personalized options</h3><p>We match your situation against the five Free Property Review paths — Quick Cash Sale, Repair Funding, a Repair &amp; Profit Partnership, listing it on the MLS, or keeping your house — and show which ones fit.</p></li>
    <li data-fix="1"><span class="num">03</span><h3>Talk it through with William</h3><p>William reviews your numbers and reaches out to walk you through what each option pays. You choose what to do, on your timeline. If keeping the house is best, we'll say so.</p></li>
  </ol>
  <figure class="house3d" role="img" aria-label="A 3D house that goes from run-down to fixed up as you read the steps"><figcaption>From problem property to fixed up. Drag to turn the house.</figcaption></figure>
  </div>
  <div class="center">${cta()}</div>
</div></section>

${solverBlock()}
${guideCta()}

<section class="sec"><div class="wrap">
  ${sectionHead('Serving Jacksonville &amp; Northeast Florida', 'Free Property Review helps homeowners across Jacksonville and the surrounding communities. If your property is in one of these areas, your free property review is ready whenever you are.')}
  <ul class="areas">${AREAS.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
  <p class="small center">Don't see your area listed? We work across Duval, Clay, St. Johns, and Nassau counties — just ask.</p>
</div></section>

<section class="sec alt"><div class="wrap">
  ${sectionHead('From the Property Solutions Blog', 'Real answers for Jacksonville homeowners — new posts twice a week.')}
  <div class="post-grid">${POSTS.slice(0, 3).map(p => postCard(p)).join('')}</div>
  <div class="center"><a class="btn btn-ghost-dark" href="/blog">View all articles</a></div>
</div></section>

<section class="stats"><div class="wrap">
  <div><strong>24/7</strong><span>Property reviews any time, day or night</span></div>
  <div><strong>0</strong><span>Obligation or cost for your review</span></div>
  <div><strong>5</strong><span>Possible solutions, not just one cash offer</span></div>
</div></section>`;
  return page({ title: "Selling Isn't Your Only Option | Jacksonville, FL", desc: "Selling isn't your only option. Tell us what's happening with your Jacksonville property and see every path that fits — free, 24/7.", url: '/' }, body, '/');
}

function problemPage(p) {
  const faqSchema = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };
  const body = `
<section class="hero hero-sm"><div class="wrap narrow">
  <h1>${esc(p.h1)}</h1>
  <p class="lead">${esc(p.sub)}</p>
  ${cta('See My Options — Free Review')}
</div></section>
<section class="sec"><div class="wrap narrow prose">
  <p class="intro">${esc(p.intro)}</p>
  ${p.sections.map(([h, t]) => `<h2>${esc(h)}</h2><p>${esc(t)}</p>`).join('')}
  <div class="help-box"><h3>How Free Property Review Can Help</h3><ul>${p.helps.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>
</div></section>
${p.story ? `<section class="sec alt"><div class="wrap narrow">${sectionHead('Real People. Real Solutions.')}<div class="story-one">${storyCard(p.story)}</div><div class="center">${cta()}</div>${storiesNote}</div></section>` : ''}
${solverBlock('See Your Options — Free Property Review', "Answer a few questions and we'll show which solutions may fit your situation. No obligation.", p.key)}
<section class="sec"><div class="wrap narrow">
  ${sectionHead('Frequently Asked Questions')}
  <div class="faqs">${p.faqs.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
</div></section>
<script type="application/ld+json">${JSON.stringify(faqSchema).replace(/</g, '\\u003c')}</script>`;
  return page({ title: p.title, desc: p.desc, url: '/' + p.slug }, body, '/' + p.slug);
}

function about() {
  const body = `
<section class="hero hero-sm"><div class="wrap narrow">
  <h1>About William Wallace</h1>
  <p class="lead">Most "we buy houses" investors have one tool: a low cash offer. William is different. As a <strong>licensed Florida real estate sales associate</strong> with <strong>Dalton Wade Realty</strong> and an investor, he can buy your house, fund repairs, partner on a renovation, list it on the MLS at full retail value, or help you keep it. That's five ways to help — so selling isn't your only option.</p>
  <div class="row">${cta('See My Options — Free Review')}<a class="btn btn-ghost" href="${tel}">Talk With William</a></div>
</div></section>
<section class="sec"><div class="wrap">
  ${sectionHead('Five Ways William Can Help', 'The right option depends on your property, your equity, and your goals. William reviews all five with you — and tells you honestly which one fits best.')}
  <div class="ways">${[
    ['Quick Cash Sale', 'Sell as-is for cash. No repairs, no listing, no commissions. Close on your timeline.'],
    ['Repair Funding', 'We fund the repairs your house needs so you can maximize its value before deciding what to do. Repaid when you sell or refinance. Terms and qualifications apply.'],
    ['Repair & Profit Partnership', 'We fund and manage a full renovation, sell at retail value, and split the additional profit with you under a clear written agreement.'],
    ['List It on the MLS', "As a licensed agent, William can list your house on the MLS at full retail value when it's in good shape — an option most investors can't offer."],
    ['Keep Your House', "If keeping it is best, I'll say so and help you plan for it."]
  ].map(([n, t], i) => `<div class="way"><span class="num">0${i + 1}</span><h3>${esc(n)}</h3><p>${esc(t)}</p></div>`).join('')}</div>
  <p class="small center">William may buy your property as a principal investor or represent you as a licensed agent with Dalton Wade Realty. He'll always tell you which, in writing.</p>
</div></section>
<section class="sec alt"><div class="wrap narrow prose">
  <h2>Florida Real Estate License</h2>
  <p>William is a licensed Florida real estate sales associate. An active member of the local Board of Realtors, he is also a real estate investor who buys, funds, and partners on Jacksonville properties.</p>
  <p>Why does that matter to you? As a licensed agent, William is held to professional standards and oversight under Florida real estate license law — and he can offer a path most investors can't: listing your house on the MLS at full retail value. If that pays you more than a cash sale, he'll tell you. If a cash sale or a renovation partnership is the better fit, he'll tell you that too.</p>
  <div class="help-box"><h3>What being licensed means for you</h3><ul><li>Professional standards and oversight under Florida real estate license law.</li><li>A full retail MLS listing is an option — not just an investor cash offer.</li><li>Honest guidance on which of the five options fits your situation best.</li></ul></div>
</div></section>
${solverBlock('See Which Option Fits Your Property', "Answer a few questions and William's Property Problem Solver will show which of the five options may fit your situation — including listing on the MLS or keeping your house. Free, no obligation.")}
<section class="sec"><div class="wrap narrow"><div class="disclosure"><h3>Required Disclosure</h3><p>William is a licensed Florida real estate sales associate, affiliated with Dalton Wade Realty. Any purchase of your property by Free Property Review is a principal investment transaction, not a real estate brokerage service. If you choose to list and sell through William as your agent, that is a separate representation governed by Florida real estate license law. You are never obligated to use any particular service, and all property reviews are free with no obligation.</p></div></div></section>`;
  return page({ title: 'About William — Jacksonville Agent & Investor', desc: 'William is a licensed Florida agent with Dalton Wade Realty and a local investor. See the five ways he can help Jacksonville homeowners.', url: '/about-william' }, body, '/about-william');
}

function blogIndex() {
  const [first, ...rest] = POSTS;
  const body = `
<section class="hero hero-sm"><div class="wrap narrow">
  <h1>The Property Solutions Blog</h1>
  <p class="lead">Real answers for Jacksonville homeowners with a property problem. Selling isn't your only option — here's how to think through repairs, inherited houses, code violations, and every path available to you.</p>
  <ul class="trust"><li>Jacksonville, FL</li><li>New posts twice a week</li></ul>
</div></section>
<section class="sec"><div class="wrap">
  ${first ? postCard(first, true) : ''}
  ${sectionHead('Latest Articles', 'Fresh Jacksonville property guidance, posted twice a week.')}
  <div class="post-grid">${rest.map(p => postCard(p)).join('')}</div>
</div></section>
<section class="band"><div class="wrap narrow center">
  <h2>Have a Property Problem Right Now?</h2>
  <p>Reading is a great start. I'm William, a Jacksonville local and licensed Florida agent — if you want answers for your specific house, request a free Property Review and I'll show you which option fits your situation. No obligation.</p>
  <div class="row center-row"><a class="btn btn-gold" href="/#solver">Request a Property Review</a><a class="btn btn-ghost" href="${tel}">Call or text ${esc(PHONE)}</a></div>
  <p class="small">Jacksonville, FL · Duval, Clay &amp; St. Johns counties · Available 7 days a week</p>
</div></section>`;
  return page({ title: 'Jacksonville Property Solutions Blog | Free Property Review', desc: "Jacksonville property problem-solving and option guides. Selling isn't your only option — repairs, inherited houses, code violations, and more.", url: '/blog' }, body, '/blog');
}

function blogPost(p) {
  const schema = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.desc, datePublished: p.date, author: { '@type': 'Person', name: 'William Wallace' }, publisher: { '@type': 'Organization', name: 'Free Property Review' }, image: SITE + '/img/og.png', mainEntityOfPage: `${SITE}/blog/${p.slug}` };
  const more = POSTS.filter(x => x.slug !== p.slug).slice(0, 3);
  const body = `
<article>
<section class="hero hero-sm"><div class="wrap narrow">
  <p class="crumbs"><a href="/blog">Blog</a> · ${esc(p.category)}</p>
  <h1>${esc(p.title)}</h1>
  <p class="meta-line">William Wallace · ${fmtDate(p.date)} · ${p.read} min read</p>
</div></section>
<section class="sec"><div class="wrap narrow prose">
  ${md(p.body)}
  <div class="help-box cta-box"><p>${esc(p.cta || 'Run a free Property Review and see which option fits your house.')}</p>
  <div class="row"><a class="btn btn-gold" href="/#solver">Request a Property Review</a><a class="btn btn-ghost-dark" href="${tel}">or call/text ${esc(PHONE)}</a></div></div>
</div></section>
</article>
<section class="sec alt"><div class="wrap">${sectionHead('Keep Reading')}<div class="post-grid">${more.map(x => postCard(x)).join('')}</div></div></section>
<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`;
  return page({ title: `${p.title} — Free Property Review`, desc: p.desc, url: '/blog/' + p.slug, type: 'article' }, body, '/blog');
}

function guide() {
  const body = `
<section class="hero hero-sm"><div class="wrap narrow">
  <h1>The Free Property Solutions Guide</h1>
  <p class="lead">The options most investors won't tell you about — explained simply, so you can decide what's right for your Jacksonville property before you talk to anyone.</p>
</div></section>
<section class="sec"><div class="wrap guide-grid">
  <div class="prose">
    <h2>What's inside</h2>
    <ul>
      <li>Why 'we buy houses for cash' is only one of your real options.</li>
      <li>How Repair Funding lets you fix a house without paying out of pocket.</li>
      <li>How a Repair &amp; Profit Partnership can return 20–40% more than an as-is sale.</li>
      <li>When keeping the house is actually the right call — and the local help that exists.</li>
      <li>A simple worksheet to estimate which option fits your equity and timeline.</li>
    </ul>
  </div>
  <form class="card guide-form" data-guide-form>
    <h3>Get the guide emailed to you</h3>
    <p class="small">Just your first name and email — no phone number required, no obligation. We'll send the guide and you can decide what to do next.</p>
    <label>First name<input name="first" autocomplete="given-name" required maxlength="60"></label>
    <label>Email address<input name="email" type="email" autocomplete="email" required maxlength="120"></label>
    <input class="hp" name="company" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn btn-gold" type="submit">Email Me the Guide</button>
    <p class="small">We respect your privacy. No spam, and you can unsubscribe anytime.</p>
    <p class="form-msg" role="status" aria-live="polite"></p>
  </form>
</div>
<div class="wrap narrow center"><p>Already know you want a full review? Skip the guide and <a href="#solver">start your free Property Problem Solver</a> — it takes about 3 minutes and shows your personalized options.</p></div>
</section>
${solverBlock()}`;
  return page({ title: 'Free Property Solutions Guide — Jacksonville, FL', desc: 'Not ready for a full property review? Get the free Property Solutions Guide — the options most investors won\'t tell you about. Emailed instantly, no obligation.', url: '/property-solutions-guide' }, body);
}

function legal(kind) {
  const privacy = kind === 'privacy';
  const body = `<section class="hero hero-sm"><div class="wrap narrow"><h1>${privacy ? 'Privacy Policy' : 'Terms &amp; Conditions'}</h1><p class="lead">Last updated December 3, 2026</p></div></section>
<section class="sec"><div class="wrap narrow prose">${privacy ? `
<p>Free Property Review, operated by NONI HOLDINGS LLC ("we", "us"), runs freepropertyreview.com. This policy explains what we collect and how we use it.</p>
<h2>What we collect</h2><p>Information you give us — your name, email, phone number, property address, and answers to the Property Problem Solver — plus messages you send by chat, text, email, or phone. We also record basic visit information such as the page you came from and the campaign link you clicked, so we know which of our posts and ads help homeowners find us.</p>
<h2>How we use it</h2><p>To review your property, contact you about your options, schedule a call, answer your questions, and send the guide or follow-ups you asked for. Calls and chats may be answered by our AI assistant and may be recorded and transcribed so William can review them.</p>
<h2>Text messages</h2><p>If you check the consent box, we may send calls and text messages about your property review, including automated messages. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of any purchase. <strong>We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes.</strong> Text-messaging opt-in data and consent will not be shared with any third parties or affiliates.</p>
<h2>Sharing</h2><p>We share information only with the service providers that help us run the business (for example, our email, phone, and hosting providers), with Dalton Wade Realty when William represents you as an agent, or when the law requires it. We never sell your information.</p>
<h2>Your choices</h2><p>You can ask us to update or delete your information, or stop contacting you, at any time: call or text ${esc(PHONE)} or reply to any email.</p>` : `
<p>freepropertyreview.com is operated by NONI HOLDINGS LLC, doing business as Free Property Review. By using this site you agree to these terms.</p>
<h2>No obligation</h2><p>Property reviews are free. Nothing on this site is an offer to buy your property or a promise of any result. Any offer, funding, partnership, or listing agreement happens only in a separate written agreement.</p>
<h2>Not legal, tax, or financial advice</h2><p>Articles and the Property Problem Solver give general information. Talk with an attorney, tax professional, or HUD-approved housing counselor about your specific situation.</p>
<h2>Licensing</h2><p>${esc(DISCLOSURE)}</p>
<h2>Funding</h2><p>Repair Funding and the Repair &amp; Profit Partnership are subject to terms and qualifications and are generally available for non-owner-occupied properties.</p>
<h2>SMS Terms</h2><p><strong>Program:</strong> Free Property Review text messages, operated by NONI HOLDINGS LLC. If you check the consent box on our Property Review form, or text us first, we may text you about your property review, appointment reminders, and follow-ups. Messages may be sent by an automated system. <strong>Message frequency varies</strong> (usually a few messages per review). <strong>Message and data rates may apply.</strong> Consent is not a condition of any purchase.</p><p><strong>To stop:</strong> reply <strong>STOP</strong> at any time and you will get one final confirmation and no further texts. <strong>For help:</strong> reply <strong>HELP</strong>, call ${esc(PHONE)}, or email william@wiwallace.com. Carriers are not liable for delayed or undelivered messages. We do not sell or share your phone number or text-messaging opt-in with third parties or affiliates for their marketing. See our <a href="/privacy-policy">Privacy Policy</a>.</p>
<h2>AI assistant</h2><p>Our website chat, phone line, and text messages may be answered by an AI assistant. It can make mistakes; William confirms every number and every option personally.</p>
<h2>Contact</h2><p>Call or text ${esc(PHONE)}.</p>`}</div></section>`;
  return page({ title: (privacy ? 'Privacy Policy' : 'Terms & Conditions') + ' — Free Property Review', desc: 'Free Property Review ' + (privacy ? 'privacy policy' : 'terms and conditions') + '.', url: privacy ? '/privacy-policy' : '/terms-and-conditions' }, body);
}

function textSignup() {
  const body = `<section class="hero hero-sm"><div class="wrap narrow"><h1>Get Text Updates About Your Property</h1><p class="lead">Request your free Property Review and choose whether we can text you about it. Free, no obligation.</p></div></section>
<section class="sec"><div class="wrap narrow"><form class="card" data-text-signup>
  <div class="grid2"><label>First name<input name="first" required maxlength="60" autocomplete="given-name"></label><label>Last name<input name="last" maxlength="60" autocomplete="family-name"></label><label>Email<input name="email" type="email" maxlength="120" autocomplete="email"></label><label>Mobile phone<input name="phone" type="tel" required maxlength="20" autocomplete="tel"></label></div>
  <label>Property address<input name="address" required maxlength="160" autocomplete="street-address"></label>
  <div class="grid4"><label>City<input name="city" maxlength="60" value="Jacksonville"></label><label>State<input name="state" maxlength="2" value="FL"></label><label>ZIP<input name="zip" maxlength="10" inputmode="numeric"></label></div>
  <input class="hp" name="company" tabindex="-1" autocomplete="off" aria-hidden="true">
  <label class="consent"><input type="checkbox" name="consent" value="1"> <span>By checking this box, I agree to receive text messages from Free Property Review at the number provided about my property review, appointment reminders, and follow-ups, including automated messages. Message frequency varies. Msg &amp; data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of any purchase. See our <a href="/privacy-policy">Privacy Policy</a> and <a href="/terms-and-conditions">Terms &amp; Conditions</a>.</span></label>
  <p class="small">The checkbox is optional. If you leave it unchecked, we will only call or email you about your review.</p>
  <p class="form-msg" role="status" aria-live="polite"></p>
  <button class="btn btn-gold" type="submit">Send My Free Property Review</button>
</form>
<p class="small">After you submit with the box checked, you'll get a text from Free Property Review confirming your request, with STOP and HELP instructions. Questions? Call or text <a href="${tel}">${esc(PHONE)}</a>.</p>
</div></section>`;
  return page({ title: 'Text Updates Sign-Up — Free Property Review', desc: 'Request a free Property Review and opt in to text updates from Free Property Review.', url: '/text-signup' }, body);
}

function bookPage(lead, slots) {
  const body = `<section class="hero hero-sm"><div class="wrap narrow"><h1>Pick a time to talk with William</h1><p class="lead">A free 15-minute call about ${lead.address ? esc(lead.address) : 'your property'}. No obligation — William will walk you through every option.</p></div></section>
<section class="sec"><div class="wrap narrow"><div class="card" data-book-token="${esc(lead.token)}">
  ${slots.length ? `<h3>Open times (Eastern)</h3><div class="slots">${slots.map(s => `<button type="button" class="slot" data-iso="${esc(s.iso)}">${esc(s.label)}</button>`).join('')}</div>` : `<p>No open times right now — call or text <a href="${tel}">${esc(PHONE)}</a> and we'll find one.</p>`}
  <p class="form-msg" role="status" aria-live="polite"></p>
  <p class="small">Prefer to talk now? Call or text <a href="${tel}">${esc(PHONE)}</a>.</p>
</div></div></section>`;
  return page({ title: 'Book a call with William — Free Property Review', desc: 'Pick a time for a free call with William Wallace.', url: '/book' }, body).replace('<meta name="description"', '<meta name="robots" content="noindex"><meta name="description"');
}

function notFound() {
  return page({ title: 'Page not found — Free Property Review', desc: 'Page not found.', url: '/' }, `<section class="hero hero-sm"><div class="wrap narrow"><h1>We couldn't find that page.</h1><p class="lead">But we can still help with your property.</p>${cta('Start My Free Property Review', '/#solver')}</div></section><section class="sec"><div class="wrap">${problemLinks()}</div></section>`);
}

// Landing page for viewers of the Boots & Justice story channel (links: /stories?ep=1 and so on).
function stories() {
  const body = `
<script>(function(){try{var q=new URLSearchParams(location.search);if(!q.get('utm_source')){var ep=(q.get('ep')||'').replace(/[^0-9a-z-]/gi,'').slice(0,12);q.set('utm_source','boots-and-justice');q.set('utm_medium','video');if(ep)q.set('utm_campaign','ep'+ep);history.replaceState(null,'',location.pathname+'?'+q.toString());}}catch(e){}})();</script>
<section class="hero"><div class="wrap hero-grid">
  <div>
    <p class="crumbs" style="color:var(--gold);font-weight:600;letter-spacing:.08em;text-transform:uppercase;font-size:13px">From the Boots &amp; Justice story channel</p>
    <h1>The stories are dramatized. <span class="gold">The options are real.</span></h1>
    <p class="lead">In every Boots &amp; Justice story, someone gets a rushed or lowball offer on their house and finds out they had more choices than they were told. If you're facing the same kind of pressure in Northeast Florida, here's how to see your real options, free.</p>
    <div class="row">${cta('Start my free Property Review')}<a class="btn btn-ghost" href="${tel}">Call or text ${esc(PHONE)}</a></div>
    <ul class="trust"><li>Free · no obligation</li><li>3 minutes online</li><li>A real person reviews it</li></ul>
  </div>
  <figure class="hero-photo" style="background:none;border:0"><img src="/img/boots-and-justice.png" alt="Boots and Justice logo: worn boots on a porch step in front of a house" width="360" height="360" style="margin:0 auto"></figure>
</div></section>

<section class="sec alt"><div class="wrap">
  ${sectionHead('How the Homeowners in the Stories Get Help', 'The same three steps you can take tonight, from your phone.')}
  <ol class="steps">
    <li><span class="num">01</span><h3>Pick your problem</h3><p>Inherited, vacant, behind on payments, repairs you can't afford, tenant damage, code violations, divorce, storm or water damage. Choose the one that fits and answer a few quick questions. About 3 minutes, no account.</p></li>
    <li><span class="num">02</span><h3>See all five paths side by side</h3><p>Quick Cash Sale, Repair Funding, a Repair &amp; Profit Partnership, listing it on the MLS, or keeping your house. You see which ones may fit, not just one cash offer.</p></li>
    <li><span class="num">03</span><h3>Talk it through with William</h3><p>William reviews your numbers and walks you through what each option pays. You choose what to do, on your timeline. If keeping the house is best, he'll say so.</p></li>
  </ol>
  <div class="center">${cta()}</div>
</div></section>

<section class="sec"><div class="wrap">
  ${sectionHead('Five Ways We Can Help', 'The right path depends on your property, your equity, and your goals.')}
  <div class="ways">${OPTIONS.map((o, i) => `<div class="way"><span class="num">0${i + 1}</span><h3>${esc(o.name)}</h3><p>${esc(o.short)}</p></div>`).join('')}</div>
  <p class="small center">William may buy your property as a principal investor or represent you as a licensed agent with Dalton Wade Realty. He'll always tell you which, in writing.</p>
</div></section>

<section class="sec alt"><div class="wrap">
  ${sectionHead('Real People. Real Solutions.', 'Unlike the stories, these happened. Shared with permission.')}
  <div class="story-grid">${['s1', 's2', 's3', 'wilder'].map(storyCard).join('')}</div>
  ${storiesNote}
</div></section>

${solverBlock('Start Your Free Property Review', 'Answer a few questions and see which options may fit your situation. No obligation, no pressure to sell.')}

<section class="sec"><div class="wrap">
  ${sectionHead('Serving St. Augustine, Green Cove Springs, Jacksonville &amp; Northeast Florida')}
  <ul class="areas">${AREAS.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
  <p class="small center">We work across Duval, Clay, St. Johns, and Nassau counties. Don't see your town? Just ask.</p>
</div></section>
${guideCta()}
<section class="sec"><div class="wrap narrow"><p class="small center">Boots &amp; Justice stories are dramatizations: characters, events and numbers are fictional, and the stories are made with AI tools. Every situation is different and results vary. Funding terms and qualifications apply.</p></div></section>`;
  return page({ title: 'Saw It on Boots & Justice? See Your Real Options | Free Property Review', desc: 'The Boots & Justice stories are dramatized, but the options are real. See every path for your Northeast Florida property, free, in about 3 minutes.', url: '/stories' }, body, '/stories');
}

function sitemap() {
  const urls = ['/', '/stories', '/about-william', '/blog','/property-solutions-guide', '/privacy-policy', '/terms-and-conditions', '/text-signup', ...problems.map(p => '/' + p.slug), ...POSTS.map(p => '/blog/' + p.slug)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>`;
}

module.exports = { textSignup, bookPage, home, stories, problemPage, about, blogIndex, blogPost, guide, legal, notFound, sitemap, problems, posts: () => POSTS, reloadPosts, md };
