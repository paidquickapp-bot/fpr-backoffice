// Chad's phone voice options, and a sample call to William so he can hear them on a real phone line.
const config = require('./config');
const crm = require('./crm');
const msg = require('./messaging');

// Most natural-sounding voices Twilio can speak today. Key = what we store; label = what William sees.
const VOICES = [
  { id: 'Google.en-US-Chirp3-HD-Charon', label: 'Charon (man, warm, natural)' },
  { id: 'Google.en-US-Chirp3-HD-Puck', label: 'Puck (man, upbeat, natural)' },
  { id: 'Polly.Matthew-Generative', label: 'Matthew Generative (man)' },
  { id: 'Polly.Stephen-Generative', label: 'Stephen Generative (man)' },
  { id: 'Google.en-US-Chirp3-HD-Aoede', label: 'Aoede (woman, warm, natural)' },
  { id: 'Google.en-US-Chirp3-HD-Kore', label: 'Kore (woman, calm, natural)' },
  { id: 'Polly.Danielle-Generative', label: 'Danielle Generative (woman)' },
  { id: 'Polly.Ruth-Generative', label: 'Ruth Generative (woman)' },
  { id: 'Polly.Matthew-Neural', label: 'Matthew Neural (old voice, sounds more robotic)' }
];
const LINE = "Hi, thanks for calling Free Property Review. I'm so sorry to hear about your mom. Losing her and taking on her house is a lot, and you don't have to figure it out alone. What's the address of the property?";
const HOOK = () => (config.production ? (process.env.TWILIO_HOOK_BASE || 'https://fpr-backoffice.onrender.com') : config.appUrl);
const sayIn = (voice, text) => `<Say voice="${msg.esc(voice)}">${msg.esc(text)}</Say>`;

function routes(app, form) {
  // ?v=<voice id> plays one voice; no v = plays them all, numbered.
  app.post('/api/twilio/voice-sample', form, (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    const one = VOICES.find(x => x.id === req.query.v);
    if (one) return res.send(msg.twiml(`<Pause length="1"/>${sayIn('Polly.Joanna-Neural', 'Here is ' + one.label.split(' (')[0] + '.')}<Pause length="1"/>${sayIn(one.id, LINE)}<Pause length="1"/><Hangup/>`));
    const parts = VOICES.map((x, i) => `${sayIn('Polly.Joanna-Neural', `Option ${i + 1}, ${x.label.split(' (')[0]}.`)}<Pause length="1"/>${sayIn(x.id, LINE)}<Pause length="2"/>`).join('');
    res.send(msg.twiml(`<Pause length="1"/>${sayIn('Polly.Joanna-Neural', "Hi William. Here are Chad's voice options. Note the number of the one you like.")}<Pause length="1"/>${parts}${sayIn('Polly.Joanna-Neural', 'That is all of them. Pick one in your back office under Chad. Goodbye.')}<Hangup/>`));
  });
}

// Back office: "Call me with this voice" (or all voices).
function privateRoutes(app, json) {
  app.post('/api/crm/voice-sample', json, async (req, res) => {
    const v = VOICES.find(x => x.id === req.body?.voice);
    const r = await msg.callWilliam(`${HOOK()}/api/twilio/voice-sample${v ? '?v=' + encodeURIComponent(v.id) : ''}`);
    res.json(r.ok ? { ok: true } : { ok: false, error: r.error });
  });
}

module.exports = { routes, privateRoutes, VOICES };
