/** Anonymous sign-in controls without private Client boot data or embedded credentials. */
import { loginLocales } from './login-locales.ts'

/** Public capabilities and the validated anonymous-request deadline. */
export interface LoginPageOptions {
  readonly tokenLoginEnabled: boolean
  readonly requestTimeoutMs: number
}

/**
 * Render QR exchange and owner-approved pairing before authenticated Client plugins load.
 * @param options - optional Token entry and request deadline; omission disables Token and uses 10000 ms.
 * @returns credential-free HTML; applicant credentials remain in page memory until departure.
 */
export function loginPage(options: LoginPageOptions = { tokenLoginEnabled: false, requestTimeoutMs: 10000 }): string {
  const text = loginLocales.en
  const copy = JSON.stringify(loginLocales).replaceAll('<', '\\u003c')
  const token = options.tokenLoginEnabled
    ? `<form id="token-form" action="./" method="get"><label for="token" data-copy="tokenLabel">${text.tokenLabel}</label><input id="token" type="password" name="token" required autocomplete="off" autocapitalize="off" spellcheck="false"><button type="submit" data-copy="tokenSubmit">${text.tokenSubmit}</button></form>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${text.title}</title></head><body><main><h1 data-copy="title">${text.title}</h1><p data-copy="description">${text.description}</p><p role="status" id="status" aria-live="polite"></p><p id="error" hidden></p><p id="comparison" hidden><span data-copy="compare">${text.compare}</span> <strong id="code"></strong></p><button id="request" type="button" data-copy="request">${text.request}</button><button id="retry" type="button" data-copy="retry" hidden>${text.retry}</button><button id="cancel" type="button" data-copy="cancel" hidden>${text.cancel}</button><p><a href="./" data-copy="open">${text.open}</a></p>${token}<noscript>${text.scriptRequired}</noscript></main><script>
(() => {
const locales=${copy};
const timeoutMs=${JSON.stringify(options.requestTimeoutMs)};
${browserScript}
})()
</script></body></html>`
}

const browserScript = String.raw`
const language = navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
const t = locales[language];
document.documentElement.lang = language;
document.title = t.title;
for (const element of document.querySelectorAll('[data-copy]')) element.textContent = t[element.dataset.copy];
const status = document.getElementById('status');
const error = document.getElementById('error');
const request = document.getElementById('request');
const retry = document.getElementById('retry');
const cancel = document.getElementById('cancel');
const comparison = document.getElementById('comparison');
const code = document.getElementById('code');
const lifetime = new AbortController();
let operation, pollTimer, credential, ticket, retryAction;
function stopOperation() {
  clearTimeout(pollTimer);
  operation?.abort();
  operation = undefined;
}
window.addEventListener('pagehide', () => { lifetime.abort(); stopOperation(); credential = undefined; ticket = undefined; }, { once: true });
function report(message) {
  error.textContent = message;
  error.hidden = !message;
  if (message) error.setAttribute('role', 'alert');
  else error.removeAttribute('role');
}
function controls(busy) {
  request.hidden = credential !== undefined;
  request.disabled = busy;
  cancel.hidden = credential === undefined;
  cancel.disabled = false;
  retry.hidden = retryAction === undefined;
  retry.disabled = busy;
}
async function send(url, body, json = false, token = false) {
  stopOperation();
  const own = new AbortController();
  operation = own;
  const timer = setTimeout(() => own.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: token ? 'GET' : 'POST', body, credentials: 'same-origin',
      cache: 'no-store', redirect: token ? 'follow' : 'error', signal: own.signal,
      headers: token ? {} : { 'content-type': json ? 'application/json' : 'text/plain' } });
    let value;
    if (json) {
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Missing pairing response');
      let content = '';
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          if (content.length + part.value.byteLength > 4096) throw new Error('Pairing response exceeds protocol limit');
          content += String.fromCharCode(...part.value);
        }
      } finally { await reader.cancel(); reader.releaseLock(); }
      value = JSON.parse(content);
    } else { await response.body?.cancel(); }
    if (lifetime.signal.aborted || operation !== own) return;
    if (own.signal.aborted) throw new Error('Request deadline exceeded');
    return { status: response.status, value };
  } catch (failure) {
    if (!lifetime.signal.aborted && operation === own) throw failure;
  } finally {
    clearTimeout(timer);
    if (operation === own) operation = undefined;
  }
}
function newCredential() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/[+]/g, '-').replace(/[/]/g, '_').replace(/=+$/, '');
  return { id, secret };
}
function terminal(state) {
  stopOperation();
  credential = undefined;
  ticket = undefined;
  retryAction = undefined;
  comparison.hidden = true;
  code.textContent = '';
  report('');
  status.textContent = t[state];
  controls(false);
  if (state === 'completed') { request.disabled = true; location.replace(location.pathname); }
}
function schedule() {
  const remaining = ticket.expiresAt - performance.now();
  if (remaining <= 0) { terminal('expired'); return; }
  pollTimer = setTimeout(() => {
    if (performance.now() >= ticket.expiresAt) terminal('expired');
    else void pairing('status');
  }, Math.min(ticket.interval, remaining));
}
async function pairing(kind) {
  if (lifetime.signal.aborted) return;
  if (!credential) {
    try { credential = newCredential(); } catch (_secureRandomUnavailable) { report(t.cryptoUnavailable); return; }
  }
  const sent = credential;
  retryAction = undefined;
  report('');
  status.textContent = kind === 'cancel' ? t.cancelling : kind === 'request' ? t.creating : t.pending;
  controls(true);
  try {
    const result = await send('/pairing/' + kind, JSON.stringify(sent), true);
    if (!result || credential !== sent) return;
    const value = result.value;
    if (kind === 'request' && result.status === 200) {
      if (!value || value.id !== sent.id || value.secret !== sent.secret || !/^[A-Z0-9]{8}$/.test(value.code)
        || !Number.isSafeInteger(value.expiresInMs) || value.expiresInMs <= 0 || value.expiresInMs > 2147483647
        || !Number.isSafeInteger(value.pollIntervalMs) || value.pollIntervalMs <= 0 || value.pollIntervalMs > 2147483647) {
        throw new Error('Invalid pairing response');
      }
      ticket = { interval: value.pollIntervalMs, expiresAt: Math.min(ticket?.expiresAt ?? Infinity, performance.now() + value.expiresInMs) };
      code.textContent = value.code.slice(0, 4) + ' ' + value.code.slice(4);
      comparison.hidden = false;
      status.textContent = t.pending;
      controls(false);
      schedule();
      return;
    }
    if (result.status === 200 && ['completed', 'denied', 'cancelled', 'expired'].includes(value?.status)) { terminal(value.status); return; }
    if ((result.status === 200 && value?.status === 'pending') || (result.status === 429 && value?.status === 'slow-down')) {
      if (!ticket) throw new Error('Missing pairing ticket');
      controls(false);
      schedule();
      return;
    }
    throw new Error(result.status === 429 ? 'busy' : 'Pairing result unavailable');
  } catch (failure) {
    if (lifetime.signal.aborted || credential !== sent) return;
    retryAction = () => pairing(kind);
    report(failure.message === 'busy' ? t.busy : t.unknown);
    controls(false);
  }
}
request.addEventListener('click', () => { void pairing('request'); });
retry.addEventListener('click', () => { void retryAction?.(); });
cancel.addEventListener('click', () => { void pairing('cancel'); });
const form = document.getElementById('token-form');
form?.addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.getElementById('token');
  const submit = form.querySelector('button');
  if (submit.disabled) return;
  let token = input.value.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    try { const values = new URL(token).searchParams.getAll('token'); token = values.length === 1 ? values[0] : ''; }
    catch (_invalidLoginUrl) { token = ''; }
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { report(t.tokenInvalid); return; }
  const target = new URL(location.pathname, location.href);
  target.searchParams.set('token', token);
  input.value = '';
  submit.disabled = true;
  report('');
  try {
    const result = await send(target.pathname + target.search, undefined, false, true);
    if (!result) return;
    if (result.status === 200) location.replace(location.pathname);
    else report(result.status === 401 ? t.tokenInvalid : t.tokenFailed);
  } catch (_unknownSignInOutcome) { if (!lifetime.signal.aborted) report(t.tokenFailed); }
  finally { if (!lifetime.signal.aborted) submit.disabled = false; }
});
const current = new URL(location.href);
let secret = current.hash.slice(1);
const qr = current.searchParams.get('login') === 'qr';
history.replaceState(null, '', location.pathname + (qr ? '?login=qr' : ''));
if (qr) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) status.textContent = t.invalidQr;
  else {
    request.disabled = true;
    status.textContent = t.connecting;
    void send(location.pathname + '?login=qr', secret).then(result => {
      if (!result) return;
      if (result.status === 204) location.replace(location.pathname);
      else status.textContent = t.invalidQr;
    }).catch(() => { if (!lifetime.signal.aborted) status.textContent = t.unknownQr; })
      .finally(() => { if (!lifetime.signal.aborted) request.disabled = false; });
  }
}
secret = '';
`
