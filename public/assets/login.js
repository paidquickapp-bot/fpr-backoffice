let setup = false;
const $ = id => document.getElementById(id);
fetch('/api/setup-status').then(r => r.json()).then(j => {
  if (!j.setup) return;
  setup = true;
  document.querySelector('h1').textContent = 'Create your password';
  ['codeRow', 'confirmRow'].forEach(id => { $(id).hidden = false; });
  $('code').required = true; $('password2').required = true;
  $('password').autocomplete = 'new-password';
  if (j.email) $('email').value = j.email;
  $('go').textContent = 'Save password and sign in';
}).catch(() => {});
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('err');
  err.textContent = '';
  let url = '/api/login', body = { email: $('email').value, password: $('password').value };
  if (setup) {
    if ($('password').value !== $('password2').value) { err.textContent = 'The two passwords do not match.'; return; }
    url = '/api/setup'; body = { code: $('code').value.trim(), password: $('password').value };
  }
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (j.ok) location.href = '/'; else err.textContent = j.error || 'Could not sign in.';
});
