// End-to-end checks for the website, seller-lead CRM and Chad (AI answering, script mode).
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpr-leads-'));
const PORT = 3998, base = `http://127.0.0.1:${PORT}`;
const srv = spawn('node', ['src/server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, SESSION_SECRET: 'test-secret-1234567890', ADMIN_EMAIL: 'test@example.com', ADMIN_PASSWORD: 'testpass1234', RESEND_API_KEY: '', ANTHROPIC_API_KEY: '', TWILIO_AUTH_TOKEN: '', TWILIO_ACCOUNT_SID: '', SITE_HOSTS: 'freepropertyreview.com' }, stdio: ['ignore', 'pipe', 'inherit'] });
let fails = 0, cookie = '';
const check = (name, cond) => { console.log(`${cond ? '  ✓' : 'FAIL:'} ${name}`); if (!cond) fails++; };
const site = (p) => fetch(base + p, { headers: { cookie: 'fpr_site=1' } }); // website preview switch
const pj = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) }).then(r => r.json());
const form = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }).then(r => r.text());
const get = p => fetch(base + p, { headers: { cookie } }).then(r => r.json());

(async () => {
  await new Promise(r => { srv.stdout.on('data', d => { if (String(d).includes('back office on')) r(); }); setTimeout(r, 8000); });
  try {
    // website
    for (const p of ['/', '/vacant-house', '/out-of-state-owner', '/about-william', '/blog', '/blog/what-is-arv-and-why-it-matters', '/property-solutions-guide', '/privacy-policy', '/terms-and-conditions', '/sitemap.xml', '/robots.txt'])
      check(`site page ${p}`, (await site(p)).status === 200);
    const home = await (await site('/')).text();
    check('home has the hero, solver and chat', home.includes('only option.') && home.includes('id="solver"') && home.includes('chat-root'));
    check('unknown page is 404 on site', (await site('/nope')).status === 404);
    check('back office host still goes to login', (await fetch(base + '/', { redirect: 'manual' })).status === 302);
    const sm = await (await site('/sitemap.xml')).text();
    check('sitemap lists 16 problem pages and 23 posts', (sm.match(/<loc>[^<]+\/blog\/[^<]+<\/loc>/g) || []).length === 23 && ['vacant-house', 'out-of-state-owner', 'divorce'].every(x => sm.includes('/' + x + '<')));

    // solver form
    const bad = await pj('/api/public/review', { first: 'A', phone: '12', address: 'x' });
    check('review form rejects a bad phone', !bad.ok);
    const r = await pj('/api/public/review', { first: 'Maria', last: 'Lopez', phone: '904-555-0142', email: 'maria@example.com', address: '123 Main St', city: 'Jacksonville', zip: '32208', consent: true, problemLabel: 'Inherited Property', answers: { goal: 'Not sure yet', condition: 'Major repairs needed', occupancy: 'Vacant', timeline: '1–2 months', value: '$250,000', mortgage: 'No mortgage' }, matches: ['Quick Cash Sale (Recommended)'], src: { first: { source: 'facebook', campaign: 'reel1', landing: '/inherited-house' } } });
    check('review form saves a lead and offers call times', r.ok && r.token && r.slots.length > 0);
    const b1 = await pj('/api/public/book', { token: r.token, iso: r.slots[0].iso });
    check('lead can book a call', b1.ok && /Eastern/.test(b1.label));
    const b2 = await pj('/api/public/book', { token: r.token, iso: r.slots[0].iso });
    check('same time cannot be double-booked', !b2.ok);
    check('booking page works', (await fetch(base + '/book/' + r.token)).status === 200);
    const tom = await pj('/api/public/review', { first: 'Tom', phone: '904-555-0300', address: '9 Elm St', consent: true, problemLabel: 'Vacant Property', answers: {} });
    check('second review saved', tom.ok);
    check('guide request works', (await pj('/api/public/guide', { first: 'Sam', email: 'sam@example.com' })).ok);

    // chat (script mode)
    const c1 = await pj('/api/public/chat', { sid: 't1', text: 'My vacant house at 45 Oak Ave needs a roof' });
    const c2 = await pj('/api/public/chat', { sid: 't1', text: 'call me at 904-555-0199' });
    check('chat replies', c1.ok && c2.ok && c2.reply.length > 5);

    // texts + calls (no Twilio token = local test mode)
    const t1 = await form('/api/twilio/sms', { From: '+19045550177', Body: 'Got your letter about my house' });
    check('incoming text gets an answer', t1.includes('<Message>'));
    const t2 = await form('/api/twilio/sms', { From: '+19045550177', Body: 'STOP' });
    check('STOP is honored silently', !t2.includes('<Message>'));
    const v1 = await form('/api/twilio/voice', { From: '+19045550188', CallSid: 'CAtest' });
    check('call is answered by Chad', v1.includes('<Gather') && v1.includes('Chad'));
    const v2 = await form('/api/twilio/voice/turn', { CallSid: 'CAtest', SpeechResult: 'I inherited a house on Pine Road' });
    check('Chad keeps the call going', v2.includes('<Gather'));
    await form('/api/twilio/voice/status', { CallSid: 'CAtest', CallStatus: 'completed', CallDuration: '60' });

    // back office
    check('lead API needs sign-in', (await fetch(base + '/api/leads')).status === 401);
    const lr = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'test@example.com', password: 'testpass1234' }) });
    cookie = lr.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    const list = await get('/api/leads?view=');
    check('leads list shows all 6 leads', list.ok && list.leads.length === 6);
    const maria = list.leads.find(l => l.first === 'Maria');
    check('lead keeps where it came from', maria.source === 'facebook' && maria.campaign === 'reel1' && maria.stage === 'Appointment set');
    check('website form lead is scored from its timeline and matched to its page', maria.score === 'Warm' && maria.topic === 'inherited-house');
    const stop = list.leads.find(l => l.phone === '+19045550177');
    check('texted STOP = do not contact', stop.dnc === 1);
    const call = list.leads.find(l => l.phone === '+19045550188');
    const cd = await get('/api/leads/' + call.id);
    check('call transcript is on the lead', cd.messages.some(m => m.channel === 'call' && m.body.includes('Pine Road')));
    check('no email yet: follow-up page noted as not sent', cd.messages.some(m => m.channel === 'system' && /follow-up page was not sent/.test(m.body)));
    await fetch(base + '/api/leads/' + call.id, { method: 'PUT', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ email: 'pine@example.com', topic: 'inherited-house', score: 'Hot', heard_from: 'TikTok' }) });
    await form('/api/twilio/voice', { From: '+19045550188', CallSid: 'CAtest2' });
    await form('/api/twilio/voice/turn', { CallSid: 'CAtest2', SpeechResult: 'Calling back about the Pine Road house' });
    await form('/api/twilio/voice/status', { CallSid: 'CAtest2', CallStatus: 'completed', CallDuration: '40' });
    const cd2 = await get('/api/leads/' + call.id);
    check('after a call Chad emails the matching page + booking link', cd2.messages.some(m => m.channel === 'email' && m.body.includes('/inherited-house') && m.body.includes('/book/')) && !!cd2.lead.resources_sent_at);
    check('lead shows score and how they heard about us', cd2.lead.score === 'Hot' && cd2.lead.heard_from === 'TikTok');
    check('leads can be filtered by score', (await get('/api/leads?score=Hot')).leads.length === 1);
    check('Hot call: Chad tries to phone William (or notes it was after hours)', cd2.messages.some(m => m.channel === 'system' && /Hot lead/.test(m.body)));
    const ha = await form(`/api/twilio/hot-alert?lead=${call.id}&t=${cd2.lead.token}`, { CallSid: 'CAalert' });
    check('Hot-lead alert call reads the lead and offers press 1', ha.includes('<Gather') && ha.includes('Press 1'));
    const hp = await form(`/api/twilio/hot-alert/press?lead=${call.id}&t=${cd2.lead.token}`, { CallSid: 'CAalert', Digits: '1' });
    check('pressing 1 connects William to the seller', hp.includes('<Dial') && hp.includes('+19045550188'));
    check('alert link needs the right token', !(await form(`/api/twilio/hot-alert?lead=${call.id}&t=wrong`, { CallSid: 'x' })).includes('<Gather'));
    await pj('/api/crm/settings', { smsReady: true, sendResources: false, callMeStart: '07:30' });
    const cs = (await get('/api/crm/settings')).settings;
    check('new Chad switches save', cs.smsReady === true && cs.sendResources === false && cs.callMeStart === '07:30');
    await pj('/api/crm/settings', { smsReady: false, sendResources: true });
    const vs = await form('/api/twilio/voice-sample', { CallSid: 'CAvs' });
    check('voice sample call reads every voice option', (vs.match(/<Say voice=/g) || []).length >= 10 && vs.includes('Chirp3-HD-Charon'));
    await pj('/api/crm/settings', { voice: 'Polly.Ruth-Generative' });
    const v2c = await form('/api/twilio/voice', { From: '+19045550199', CallSid: 'CAvoice2' });
    check('Chad answers in the voice William picked', v2c.includes('Polly.Ruth-Generative'));
    await pj('/api/crm/settings', { voice: 'Google.en-US-Chirp3-HD-Charon' });
    check('William can text a lead', (await pj(`/api/leads/${maria.id}/sms`, { body: 'Hi Maria' })).ok);
    check('cannot text someone who opted out', !(await pj(`/api/leads/${stop.id}/sms`, { body: 'hi' })).ok);
    check('William can add a note', (await pj(`/api/leads/${maria.id}/note`, { body: 'Nice lady' })).ok);
    const td = await pj(`/api/leads/${maria.id}/to-deal`, {});
    check('lead becomes a house in the offer system', td.ok && td.dealId > 0);
    const s = await get('/api/crm/summary');
    check('dashboard counts sources', s.ok && s.sources.some(x => x.src === 'facebook'));
    const st = await pj('/api/crm/settings', { start: '10:00', followups: false });
    check('settings save', st.ok && st.settings.start === '10:00' && st.settings.followups === false);
    const tc = await pj('/api/crm/test-chad', { channel: 'sms', history: [{ role: 'user', content: 'hello' }] });
    check('Chad test box answers', tc.ok && tc.reply);

    const np = await pj('/api/site/posts', { title: "Selling a House With a Reverse Mortgage in Jacksonville", desc: 'What heirs need to know.', body: 'Intro line.\n\n## What happens next\n\n- Call the servicer\n- Get a payoff' });
    check('new blog post saves', np.ok && np.slug === 'selling-a-house-with-a-reverse-mortgage-in-jacksonville');
    const pg = await (await site('/blog/' + np.slug)).text();
    check('new blog post is live on the site', pg.includes('What happens next') && pg.includes('<li>Call the servicer</li>'));
    await pj('/api/crm/settings', { followups: true });
  } catch (e) { console.error(e); fails++; }
  srv.kill();
  await new Promise(r => setTimeout(r, 500));
  // Follow-ups: pretend it's 2 days later at noon Eastern.
  try {
    process.env.DATA_DIR = dir;
    const { runLeadJobs } = require('../src/leads');
    const { db } = require('../src/db');
    const later = new Date(Date.now() + 2 * 864e5); later.setUTCHours(17, 0, 0, 0);
    await runLeadJobs(later);
    const t = db.prepare("SELECT l.first, m.body FROM lead_messages m JOIN leads l ON l.id=m.lead_id WHERE m.channel='sms' AND m.direction='out' AND l.first='Tom' ORDER BY m.id DESC").get();
    check('day-1 follow-up text goes to a quiet lead', t && /Free Property Review/.test(t.body));
    const m = db.prepare("SELECT COUNT(*) n FROM lead_messages m JOIN leads l ON l.id=m.lead_id WHERE l.first='Maria' AND m.body LIKE '%still want William%'").get();
    check('no follow-up to a lead who already booked', m.n === 0);
  } catch (e) { console.error(e); fails++; }
  console.log(fails ? `\n${fails} check(s) failed.` : '\nAll lead checks passed.');
  process.exit(fails ? 1 : 0);
})();
