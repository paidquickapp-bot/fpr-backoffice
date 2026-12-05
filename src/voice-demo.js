// One-time voice samples: Twilio phones the business line, reads the same line in each candidate voice,
// records it, and we keep the MP3s at /voice-demo/<key>.mp3 so William can compare voices.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const msg = require('./messaging');

const VOICES = {
  danielle: 'Polly.Danielle-Generative',
  ruth: 'Polly.Ruth-Generative',
  joanna: 'Polly.Joanna-Neural',
  aoede: 'Google.en-US-Chirp3-HD-Aoede',
  kore: 'Google.en-US-Chirp3-HD-Kore',
  leda: 'Google.en-US-Chirp3-HD-Leda'
};
const LINE = "Thanks for calling Free Property Review. This is William's A I assistant. I'm so sorry to hear about your mom. Losing her and taking on her house is a lot, and you don't have to figure it out alone. What's the address of the property?";
const DIR = path.join(config.dataDir, 'voice-demo');
const HOOK = () => (config.production ? (process.env.TWILIO_HOOK_BASE || 'https://fpr-backoffice.onrender.com') : config.appUrl);
const auth = () => 'Basic ' + Buffer.from(`${config.twilio.sid}:${config.twilio.token}`).toString('base64');

async function placeCall(key) {
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.sid}/Calls.json`, {
    method: 'POST', headers: { Authorization: auth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: config.twilio.from, From: config.twilio.from, Url: `${HOOK()}/api/twilio/voice-demo?v=${key}`, Method: 'POST', Record: 'true', RecordingChannels: 'mono', RecordingStatusCallback: `${HOOK()}/api/twilio/voice-demo/recorded?v=${key}`, RecordingStatusCallbackMethod: 'POST', TimeLimit: '40' }).toString()
  });
  const j = await r.json().catch(() => ({}));
  console.log(`Voice demo ${key}: ${r.ok ? 'calling' : 'failed ' + (j.message || r.status)}`);
}

// Runs once per deploy if samples are missing (spaced out so the calls don't overlap).
async function makeMissing() {
  console.log(`Twilio settings: account SID ${config.twilio.sid ? 'set' : 'MISSING'}, auth token ${config.twilio.token ? 'set' : 'MISSING'}, phone number ${config.twilio.from ? 'set' : 'MISSING'}`);
  if (msg.smsMode() !== 'live' || !config.production) return;
  fs.mkdirSync(DIR, { recursive: true });
  const todo = Object.keys(VOICES).filter(k => !fs.existsSync(path.join(DIR, k + '.mp3')));
  for (const [i, k] of todo.entries()) setTimeout(() => placeCall(k).catch(e => console.error('voice demo', e.message)), 20000 + i * 45000);
}

function routes(app, form) {
  // What the "caller" (our own number) hears: the sample line in one voice.
  app.post('/api/twilio/voice-demo', form, (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    const v = VOICES[req.query.v];
    res.type('text/xml').send(msg.twiml(v ? `<Pause length="2"/><Say voice="${v}">${msg.esc(LINE)}</Say><Pause length="1"/><Hangup/>` : '<Hangup/>'));
  });
  app.post('/api/twilio/voice-demo/recorded', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.status(204).end();
    const key = String(req.query.v || ''); if (!VOICES[key] || !req.body.RecordingUrl) return;
    try {
      const r = await fetch(req.body.RecordingUrl + '.mp3', { headers: { Authorization: auth() } });
      if (!r.ok) throw new Error('download ' + r.status);
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(path.join(DIR, key + '.mp3'), Buffer.from(await r.arrayBuffer()));
      console.log(`Voice demo ${key}: saved`);
    } catch (e) { console.error(`Voice demo ${key}:`, e.message); }
  });
  app.get('/voice-demo/:key.mp3', (req, res) => {
    const f = path.join(DIR, String(req.params.key).replace(/[^a-z]/g, '') + '.mp3');
    if (!fs.existsSync(f)) return res.status(404).send('Not ready yet');
    res.set('Access-Control-Allow-Origin', '*').type('audio/mpeg').sendFile(f);
  });
  app.get('/voice-demo/status.json', (req, res) => res.set('Access-Control-Allow-Origin', '*').json(Object.fromEntries(Object.entries(VOICES).map(([k, v]) => [k, { voice: v, ready: fs.existsSync(path.join(DIR, k + '.mp3')) }]))));
}

module.exports = { routes, makeMissing, VOICES };
