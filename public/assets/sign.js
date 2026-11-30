// Public signing page for the seller or listing broker. No login: the private link is the key.
const $ = s => document.querySelector(s);
const view = $('#view');
const token = location.pathname.split('/').pop();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 4000); }

function pad(canvas) {
  const ctx = canvas.getContext('2d'); let drawing = false, dirty = false;
  ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0d1a59';
  const pt = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  canvas.onpointerdown = e => { drawing = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pt(e); ctx.beginPath(); ctx.moveTo(x, y); };
  canvas.onpointermove = e => { if (!drawing) return; const [x, y] = pt(e); ctx.lineTo(x, y); ctx.stroke(); dirty = true; };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; };
  return {
    clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; },
    empty: () => !dirty,
    png() {
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let x0 = width, y0 = height, x1 = 0, y1 = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < x0) return canvas.toDataURL('image/png');
      const m = 6, c = document.createElement('canvas'); c.width = x1 - x0 + m * 2; c.height = y1 - y0 + m * 2;
      c.getContext('2d').drawImage(canvas, x0 - m, y0 - m, c.width, c.height, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    }
  };
}

async function renderPdf(holder) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const data = await (await fetch(`/api/public/sign/${token}/pdf`)).arrayBuffer();
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false, standardFontDataUrl: '/vendor/pdfjs-fonts/' }).promise;
  const width = Math.min(860, holder.clientWidth || 860);
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i), base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (width / base.width) * (window.devicePixelRatio || 1) });
    const w = document.createElement('div'); w.className = 'pdfpage'; w.style.aspectRatio = `${base.width} / ${base.height}`;
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; w.appendChild(c); holder.appendChild(w);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  }
}

async function start() {
  const r = await fetch(`/api/public/sign/${token}`); const j = await r.json().catch(() => ({}));
  if (!j.ok) { view.innerHTML = `<section class="card"><h1>Signing link</h1><p class="error">${esc(j.error || 'This link is not valid.')}</p></section>`; return; }
  const isContract = j.docKind === 'contract';
  const head = `<header class="signhead"><div class="logo">NH</div><div><b>${esc(j.buyer)}</b><br><span class="muted">${esc(j.buyerAgent)} · ${esc(j.brokerage)}</span></div></header>`;
  if (j.status === 'signed') {
    view.innerHTML = `${head}<section class="card"><h1>Signed. Thank you!</h1><p>The ${isContract ? 'contract' : 'co-broker agreement'} for <b>${esc(j.address)}</b> is fully signed.</p>
      <p><a class="btn btn-d" href="/api/public/sign/${token}/pdf?download=1">Download your signed copy</a></p></section>`;
    return;
  }
  if (j.review) return reviewMode(j, head);
  view.innerHTML = `${head}
    <section class="card">
      <h1>${isContract ? 'Offer to buy your home' : 'Co-broker agreement'}</h1>
      <p style="font-size:17px"><b>${esc(j.address)}, ${esc(j.city)}, FL ${esc(j.zip)}</b></p>
      ${isContract ? `<p>Price: <b>${esc(j.price)}</b> · Buyer: ${esc(j.buyer)} · Sold as is</p>` : ''}
      <p class="note">Read the ${esc(j.docLabel)} below. The buyer has already signed. If everything looks right, sign at the bottom. If you want different terms, don't sign: reply to the buyer instead.</p>
    </section>
    <div id="doc" class="pages"></div>
    <section class="card signbox" id="signbox">
      <h2>Sign as ${esc(j.partyLabel.toLowerCase())}</h2>
      <div class="field" style="max-width:420px;margin-top:10px"><label for="nm">Your full legal name</label><input id="nm" type="text" autocomplete="name"></div>
      <div class="grid2" style="margin-top:12px">
        <div><label class="lbl">Signature</label><canvas class="pad" id="padSig" width="600" height="180"></canvas><button class="btn btn-g" data-clear="sig">Clear</button></div>
        ${isContract ? '<div><label class="lbl">Initials (goes on every page)</label><canvas class="pad" id="padIni" width="300" height="180"></canvas><button class="btn btn-g" data-clear="ini">Clear</button></div>' : ''}
      </div>
      <label class="row" style="margin:14px 0"><input type="checkbox" class="check" id="consent"> I have read this document. I agree to sign it electronically, and my electronic signature is as binding as my handwritten signature.</label>
      <button class="btn btn-p" id="go">Sign</button>
      <p class="note" style="margin-top:10px">This link is private to you and expires ${new Date(j.expires).toLocaleDateString('en-US')}. We record the time, your IP address and device with your signature.</p>
    </section>`;
  const pads = { sig: pad($('#padSig')), ini: isContract ? pad($('#padIni')) : null };
  view.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => pads[b.dataset.clear].clear());
  renderPdf($('#doc')).catch(() => { $('#doc').innerHTML = `<section class="card"><p class="error">Could not show the document here. <a href="/api/public/sign/${token}/pdf?download=1">Download it</a> to read it.</p></section>`; });
  $('#go').onclick = async () => {
    const name = $('#nm').value.trim();
    if (name.length < 3) return toast('Type your full name');
    if (pads.sig.empty()) return toast('Draw your signature');
    if (pads.ini && pads.ini.empty()) return toast('Draw your initials');
    if (!$('#consent').checked) return toast('Check the box to agree to sign electronically');
    const btn = $('#go'); btn.disabled = true; btn.textContent = 'Signing…';
    const r = await fetch(`/api/public/sign/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, signature: pads.sig.png(), initials: pads.ini ? pads.ini.png() : '', consent: true }) });
    const k = await r.json().catch(() => ({}));
    if (!k.ok) { toast(k.error || 'Something went wrong'); btn.disabled = false; btn.textContent = 'Sign'; return; }
    window.scrollTo(0, 0); start();
  };
}
// Listing agent: read the offer, then send it to the seller to sign.
function reviewMode(j, head) {
  const sent = j.forwarded.filter(f => f.status !== 'void');
  view.innerHTML = `${head}
    <section class="card">
      <h1>Offer on ${esc(j.address)}</h1>
      <p>Hi ${esc((j.agentName || '').split(' ')[0] || 'there')}, here is the offer from <b>${esc(j.buyer)}</b>: <b>${esc(j.price)}</b>, as is, already signed by the buyer. Review it below, then send it to your seller to sign online.</p>
      ${sent.length ? `<p class="note">✅ Sent to ${esc(sent[0].signer_hint)}${sent[0].email ? ' (' + esc(sent[0].email) + ')' : ''}${sent[0].status === 'signed' ? ': signed' : ''}. You can send it again below if needed.</p>` : ''}
    </section>
    <div id="doc" class="pages"></div>
    <section class="card signbox">
      <h2>Send it to your seller</h2>
      <div class="fields" style="margin-top:10px">
        <div class="field"><label for="sn">Seller's name</label><input id="sn" type="text"></div>
        <div class="field"><label for="se">Seller's email</label><input id="se" type="email" autocomplete="off"></div>
      </div>
      <div class="field" style="margin-top:10px"><label for="nt">Note to your seller (optional)</label><textarea id="nt"></textarea></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-p" id="fw">Email it to my seller</button><button class="btn btn-g" id="tx">I'll text it: give me the link</button></div>
      <div id="out" style="margin-top:12px"></div>
      <p class="note" style="margin-top:10px">Your seller gets a private link to review and sign on their phone. You and the buyer both get the fully signed copy by email. Prefer your own forms? Use the PDFs attached to the email instead.</p>
    </section>`;
  renderPdf($('#doc')).catch(() => { $('#doc').innerHTML = `<section class="card"><p class="error">Could not show the document here. <a href="/api/public/sign/${token}/pdf?download=1">Download it</a>.</p></section>`; });
  const go = async textOnly => {
    const sellerName = $('#sn').value.trim(), sellerEmail = $('#se').value.trim();
    if (!sellerName) return toast("Type the seller's name");
    if (!textOnly && !sellerEmail) return toast("Type the seller's email, or choose to text the link");
    const r = await fetch(`/api/public/sign/${token}/forward`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sellerName, sellerEmail, note: $('#nt').value, textOnly }) });
    const k = await r.json().catch(() => ({}));
    if (!k.ok) return toast(k.error || 'Something went wrong');
    $('#out').innerHTML = k.emailed ? `<p>✅ Sent to ${esc(sellerName)}. They'll get an email with a link to sign.</p>`
      : `<p>Text this link to ${esc(sellerName)}:</p><p><input type="text" readonly value="${esc(k.url)}" style="width:100%"></p><button class="btn btn-d" id="cp">Copy link</button>`;
    const cp = $('#cp'); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(k.url); toast('Copied'); } catch { $('#out input').select(); } };
  };
  $('#fw').onclick = () => go(false);
  $('#tx').onclick = () => go(true);
}

start();
