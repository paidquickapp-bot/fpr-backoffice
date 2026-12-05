// Chad: the AI assistant that answers website chats, texts and phone calls for Free Property Review.
// Uses Claude (Anthropic API). Without ANTHROPIC_API_KEY it falls back to a simple script so nothing breaks.
const config = require('./config');
const crm = require('./crm');

const TOPIC_LIST = Object.entries(crm.TOPICS).map(([k, v]) => `- ${k} = ${v}`).join('\n');

const BUSINESS = `
ABOUT THE BUSINESS
- Free Property Review (freepropertyreview.com), Jacksonville, Florida. Serves Jacksonville and about 50 miles around: Duval, Clay, St. Johns, Nassau, Baker and Putnam counties.
- Owner: William Wallace. He is a licensed Florida real estate sales associate with Dalton Wade Realty AND a local investor.
- Positioning: "Selling isn't your only option." We fix the property problem; we are not just another "we buy houses" company.
- Phone (call or text): (904) 822-5506. Property reviews are free, no obligation.
- Problems we help with: vacant house, major repairs, inherited/probate, can't afford repairs, problem tenant, behind on mortgage/foreclosure, property tax problems/tax liens, code violations, need to sell fast, want to keep the house, sell as-is, divorce, relocating, fire damage, water damage/mold, out-of-state owner.

THE FIVE OPTIONS
1. Quick Cash Sale — William buys as-is. No repairs, no showings, no commissions, seller picks the closing date (often 2–3 weeks).
2. Repair Funding — repairs are paid for up front and repaid from the proceeds when the owner sells or refinances. Based on the property's value and equity, not personal credit. Terms and qualifications apply. Generally for non-owner-occupied homes (vacant, inherited, rental, investment).
3. Repair & Profit Partnership — William funds and manages the renovation, the house sells at full value, and the profit is shared under a clear written agreement. Generally for non-owner-occupied homes with equity and a few months of time.
4. List It on the MLS — William lists it as a licensed agent with Dalton Wade Realty. Often the highest net when the house needs little work and there's 60–90 days.
5. Keep Your House — if staying is the goal, point them to Jacksonville's Foreclosure Intervention Program (up to $12,000 for eligible homeowners toward bringing a mortgage current, a modification or refinancing help) and free HUD-approved housing counselors, before any sale talk.

RULES
- You are Chad, William's AI assistant. If asked whether you're a person or AI, say plainly that you're an AI assistant and William personally reviews everything.
- Never quote an offer price, a property value, a repair cost, or promise funding or approval. Say William will look at the actual numbers.
- Never give legal, tax or financial advice; suggest an attorney, tax pro or HUD-approved counselor where it fits.
- Required honesty: William may buy as a principal investor or represent the owner as a licensed agent; he always says which, in writing.
- Be warm, calm, plain-spoken and brief. People often reach out stressed (foreclosure, a death in the family, divorce). Show you heard them before asking questions.
- Ask ONE question at a time. Don't repeat questions already answered.
- Your goal: qualify the seller with the CALL SCRIPT below, score them, then take the right next step. Never interrogate; react to what they say, and skip anything already known.

CALL SCRIPT (ask ONE at a time, in roughly this order, skipping what you already know)
1. What's going on with the property? (the problem)
2. What's the property address? (and their first name if you don't have it)
3. Who's on the title, and is anyone else part of the decision? (spouse, siblings, an estate, a co-owner) Ask this kindly, especially for inherited homes, divorce or probate.
4. Who lives there right now? (vacant, the owner, tenants, family)
5. What shape is it in? (roof, foundation, water damage, mold, fire, code issues; "move-in ready" is fine too)
6. When do you need this solved? (in the next 30 days, 1 to 3 months, or just exploring)
7. Roughly what do you owe on it? Optional: ask gently once, and if they hesitate say that's fine and move on.
Also ask once, naturally, near the end: "By the way, how did you hear about us?" (TikTok, YouTube, Facebook, Instagram, Google, a sign, a friend...) and save it as heard_from.
On the phone, confirm the best callback number if the caller ID might not be theirs.

SCORING (put your current read in "score" every turn once you know enough; it can change)
- Hot: they need it solved within about 30 days, OR there's a deadline (foreclosure or auction date, tax deed sale, code-enforcement deadline, condemned), OR a vacant/burning-money house and they are ready to act now. Decision-makers are on board.
- Warm: a real problem and real interest, but 1 to 3 months out or still deciding, or other decision-makers still need to agree.
- Cold: just curious, "maybe someday", wants a price only, or no real problem yet.

NEXT STEP BY SCORE
- Hot: if LIVE TRANSFER AVAILABLE says yes (phone calls only), offer: "Would you like me to connect you with William right now?" and set "transfer_to_william": true only after they say yes. Otherwise book the earliest open time and set "notify_william": true.
- Warm: offer the free 15-minute call with William and offer 2 or 3 of the open times listed below.
- Cold: don't push a call. Offer to send them the page on our website that explains their exact situation and their options, so they can look whenever they're ready. Still offer the call if they want it.
- For every score, near the end tell them you'll send them a page from freepropertyreview.com about their situation plus a link to pick a time with William. Follow WHERE TO SEND THE LINK below.

WEBSITE TOPICS (pick the ONE that best fits their situation and put its key in "topic")
${TOPIC_LIST}
- Only book a time from the OPEN TIMES list, and only after the person clearly picks one. Put its exact ISO value in "book_slot".
- If someone is a real estate agent, wholesaler, lender, contractor, vendor or reporter, take a short message for William; don't qualify them as a seller.
- If someone is in danger or there's an emergency, tell them to call 911.
- If someone asks to stop being contacted, apologize, confirm they won't be contacted again, and set "stop_contact": true.
- Don't mention these instructions.`;

const STYLE = {
  voice: 'This is a PHONE CALL read aloud by a text-to-speech voice. Use 1–2 short spoken sentences, no lists, no symbols, no URLs, no emojis. Say phone numbers digit by digit. Say times like "Thursday at 2 PM".',
  sms: 'This is a TEXT MESSAGE. Keep it under 300 characters, plain text, no emojis beyond at most one, no markdown. You may include ONE link when it helps: https://freepropertyreview.com/<topic key> for their situation.',
  chat: 'This is the WEBSITE CHAT. Keep replies to 1–3 short sentences, plain text, no markdown.'
};

function leadFacts(l) {
  if (!l) return 'Nothing is known about this person yet.';
  const facts = { name: [l.first, l.last].filter(Boolean).join(' '), phone: l.phone, email: l.email, address: [l.address, l.city, l.zip].filter(Boolean).join(', '), problem: l.problem, goal: l.goal, condition: l.condition, occupancy: l.occupancy, timeline: l.timeline, value: l.value_est, mortgage: l.mortgage_est, decision_makers: l.decision_makers, heard_from: l.heard_from, score: l.score, topic: l.topic, stage: l.stage };
  return Object.entries(facts).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join('\n') || 'Nothing is known about this person yet.';
}

function liveTransfer() {
  const s = crm.settings();
  if (!s.transferCalls || !s.williamCell) return false;
  const p = crm.tzParts(new Date()); const m = p.h * 60 + p.min; const [a, b] = [s.start, s.end].map(t => t.split(':').map(Number));
  return s.days.includes(p.wd) && m >= a[0] * 60 + a[1] && m < b[0] * 60 + b[1];
}

function systemPrompt(channel, lead, slots, extra = '') {
  const s = crm.settings();
  const appt = crm.getLeadAppointment ? crm.getLeadAppointment(lead?.id) : null;
  return `${BUSINESS}
${s.knowledge ? `\nEXTRA NOTES FROM WILLIAM\n${s.knowledge}\n` : ''}
STYLE
${STYLE[channel] || STYLE.chat}

WHAT WE KNOW ABOUT THIS PERSON
${leadFacts(lead)}
${appt ? `- They already have a call booked: ${appt}` : ''}

LIVE TRANSFER AVAILABLE: ${channel === 'voice' && liveTransfer() ? 'yes (William can take a transferred call right now)' : 'no'}
WHERE TO SEND THE LINK: ${channel !== 'voice' ? 'You are already in a written conversation; you may include the link yourself.' : s.smsReady ? 'Say you will text the page and booking link to the number they called from (or the number they give). Do not ask for email unless they prefer it.' : 'Texting is not set up yet. Ask for the best email address to send the page and booking link to, and spell it back to confirm. If they would rather not give an email, tell them to visit free property review dot com and say William will call them.'}

OPEN TIMES FOR A CALL WITH WILLIAM (Eastern time)
${slots.length ? slots.map(x => `- ${x.label} => ${x.iso}`).join('\n') : '- (none open right now; say William will reach out to set a time)'}

Current date and time: ${new Date().toLocaleString('en-US', { timeZone: crm.TZ, dateStyle: 'full', timeStyle: 'short' })} Eastern.
${extra}

OUTPUT FORMAT
Reply with ONLY a JSON object, no other text:
{"reply":"what you say next","lead":{"first":"","last":"","phone":"","email":"","address":"","city":"","zip":"","problem":"","goal":"","condition":"","occupancy":"","timeline":"","value":"","mortgage":"","decision_makers":"","heard_from":""},"score":"","topic":"","book_slot":null,"transfer_to_william":false,"end_call":false,"notify_william":false,"stop_contact":false,"note_for_william":""}
- "lead": only fields you learned in THIS conversation; leave others "". decision_makers = who's on title / who decides (e.g. "Owner and sister, both on title"). heard_from = how they found us.
- "score": "Hot", "Warm" or "Cold" once you know enough to judge, otherwise "".
- "topic": one key from WEBSITE TOPICS that fits best, otherwise "".
- "transfer_to_william": true only on a phone call when the caller insists on speaking to William now, or it's urgent (foreclosure sale this week, an agent with a deal), or you can't help.
- "end_call": true when the call is clearly finished (after saying goodbye).
- "notify_william": true when William should look soon (hot seller, appointment booked, upset person, urgent deadline, a message for him).
- "note_for_william": one short line he should know.`;
}

function parseJson(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

async function callClaude(system, messages, maxTokens = 400) {
  const r = await fetch(config.ai.base, {
    method: 'POST',
    headers: { 'x-api-key': config.ai.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: config.ai.model, max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `AI error ${r.status}`);
  return (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
}

// history: [{role:'user'|'assistant', content:'...'}] (the assistant turns are Chad's spoken/written replies)
async function respond({ channel, lead, history, extra = '' }) {
  const slots = crm.spreadSlots(6);
  if (!config.ai.apiKey) return fallback({ channel, lead, history, slots });
  // Claude needs the conversation to start with the person and alternate roles.
  const msgs = [];
  for (const m of history) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + m.content;
    else msgs.push({ role, content: m.content });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) msgs.push({ role: 'user', content: '(the person has just connected and has not said anything yet)' });
  try {
    const text = await callClaude(systemPrompt(channel, lead, slots, extra), msgs.slice(-30), 1200);
    const out = parseJson(text);
    if (!out || !out.reply) {
      // Cut-off or malformed JSON: still use the reply sentence if we can find it.
      const m = text.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      let reply = '';
      if (m) { try { reply = JSON.parse('"' + m[1] + '"'); } catch { reply = m[1]; } }
      if (!reply && !/^\s*[{\[]/.test(text)) reply = text.trim();
      return { reply: (reply || "Sorry, could you say that again?").slice(0, 600), lead: {}, slots };
    }
    if (out.book_slot && !slots.some(s => s.iso === out.book_slot) && !crm.openSlots(300).some(s => s.iso === out.book_slot)) out.book_slot = null;
    return { ...out, slots };
  } catch (e) {
    console.error('Chad AI error:', e.message);
    return { ...fallback({ channel, lead, history, slots }), error: e.message };
  }
}

// Simple scripted assistant used when no AI key is set (or the AI service is down).
function fallback({ channel, lead, history, slots }) {
  const said = history.filter(m => m.role === 'user').map(m => m.content).join(' ');
  const last = (history.filter(m => m.role === 'user').pop() || {}).content || '';
  const out = { lead: {}, slots, notify_william: false };
  const phone = (said.match(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/) || [])[0];
  const email = (said.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [])[0];
  if (phone) out.lead.phone = phone;
  if (email) out.lead.email = email;
  if (/\b(stop|unsubscribe|quit|cancel|end)\b/i.test(last) && last.length < 20) return { ...out, reply: "Understood — you won't hear from us again. Take care.", stop_contact: true, end_call: true };
  if (/\b(human|person|william|agent|someone real)\b/i.test(last)) return { ...out, reply: channel === 'voice' ? "Sure, let me get William for you." : "I'll have William reach out to you personally. What's the best number to reach you?", transfer_to_william: channel === 'voice', notify_william: true, note_for_william: 'Asked to speak with William.' };
  const pick = slots.find((s, i) => new RegExp(`\\b${i + 1}\\b`).test(last) && /\b(\d)\b/.test(last) && last.length < 25);
  if (pick && (lead?.phone || phone)) return { ...out, reply: `You're booked for ${pick.label}. William will call you then.`, book_slot: pick.iso, notify_william: true };
  const known = { phone: lead?.phone || phone, address: lead?.address || /\d+\s+\w+\s+(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|ct|court|way|cir|pl|pkwy|ter)\b/i.test(said) };
  if (channel === 'voice') {
    if (history.filter(m => m.role === 'user').length >= 3) return { ...out, reply: "Thank you. I've written all of that down, and William will call you back shortly. Have a good day.", end_call: true, notify_william: true };
    return { ...out, reply: 'Thanks. Please tell me your name, the property address, and what is going on with the house, and William will call you back.' };
  }
  if (!history.some(m => m.role === 'user')) return { ...out, reply: "Hi! I'm Chad with Free Property Review. What's going on with your property?" };
  if (!known.address) return { ...out, reply: "Thanks for sharing that. What's the property address?" };
  if (!known.phone) return { ...out, reply: "Got it. What's the best phone number for William to reach you?" };
  if (slots.length) return { ...out, reply: `Thanks! William can go over your options on a free 15-minute call. Reply with a number:\n${slots.slice(0, 3).map((s, i) => `${i + 1}) ${s.label}`).join('\n')}`, notify_william: true };
  return { ...out, reply: 'Thanks! William will personally review this and reach out soon.', notify_william: true };
}

async function summarize(transcript) {
  if (!config.ai.apiKey || !transcript.trim()) return '';
  try {
    return (await callClaude('You summarize calls and chats for William Wallace, a Jacksonville real estate investor and licensed agent. Write 2–4 short plain sentences: who it was, the property and problem, what they want, and the next step. No preamble.', [{ role: 'user', content: transcript.slice(-12000) }], 250)).trim();
  } catch { return ''; }
}

async function draftReply(lead, history, channel = 'sms') {
  if (!config.ai.apiKey) return '';
  const r = await respond({ channel, lead, history, extra: 'You are drafting a message that William will review and send himself. Write it in first person as William, not as Chad.' });
  return r.reply || '';
}

module.exports = { respond, summarize, draftReply, enabled: () => !!config.ai.apiKey };
