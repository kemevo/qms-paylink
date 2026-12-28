// PayLink embed: a "Pay with PayLink" button for any web page.
//   <script src="https://<paylink site>/paylink.js"></script>
//   <button data-paylink data-to="0x…" data-amount="2.5" data-token="USDC" data-note="Order 7"></button>
// The button opens the PayLink pay page in a new tab and watches the chain. It fires
// "paylink:update" on every change and "paylink:paid" once the payment is final.
(() => {
const CFG = /*CONFIG*/;
/*CORE*/
const SITE = /*SITE*/ || new URL(document.currentScript.src).origin + '/';
const LABEL = { 'awaiting finality': 'Paid, waiting for finality…', 'awaiting explorer': 'Paid, confirming…', final: 'Paid', 'sources disagree': 'Needs review' };

// Build a request and its links. Pass ref to reuse an order id you already stored.
function request(o) {
  const r = makeRequest(CFG, { to: o.to, symbol: o.token, amount: String(o.amount), note: o.note || '', ...(o.ref ? { ref: o.ref } : {}), ...(o.sig ? { sig: o.sig } : {}) });
  return { ...r, payUrl: `${SITE}#pay?${requestQuery(r)}`, receiptUrl: tx => `${SITE}#receipt?${requestQuery(r)}&tx=${tx}` };
}
// One look at the chain: the best payment that matches the request exactly, or null.
async function check(r) {
  const rank = ['final', 'awaiting explorer', 'awaiting finality', 'sources disagree'], all = await findPayments(CFG, r);
  all.sort((a, b) => rank.indexOf(a.status) - rank.indexOf(b.status));
  return all[0] ? { ...all[0], payer: checksum(all[0].payer), paid: all[0].status === 'final', receiptUrl: `${SITE}#receipt?${requestQuery(r)}&tx=${all[0].tx}` } : null;
}
// Poll until the payment is final. Returns a function that stops the polling.
function watch(r, onUpdate, { every = 5000 } = {}) {
  let stop = false, last = '';
  (async function tick() {
    if (stop) return;
    try { const p = await check(r); if (p && p.status !== last) { last = p.status; onUpdate(p); } if (p && p.paid) return; } catch {}
    setTimeout(tick, every);
  })();
  return () => { stop = true; };
}
function attach(el, o = {}) {
  const d = el.dataset; let r;
  try { r = request({ to: o.to || d.to, amount: o.amount || d.amount, token: o.token || d.token, note: o.note || d.note, ref: o.ref || d.ref }); }
  catch (e) { el.textContent = 'PayLink: ' + e.message; el.disabled = true; return null; }
  const idle = el.textContent.trim() || `Pay ${r.amount} ${r.symbol} with PayLink`; el.textContent = idle;
  const fire = (name, detail) => el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
  let watching = false;
  const start = () => { if (watching) return; watching = true; watch(r, p => { el.textContent = LABEL[p.status] || idle; if (p.paid) el.disabled = true; fire('paylink:update', { request: r, ...p }); if (p.paid) fire('paylink:paid', { request: r, ...p }); }); };
  el.addEventListener('click', () => { window.open(r.payUrl, '_blank', 'noopener'); el.textContent = 'Waiting for payment…'; start(); });
  return r;
}
window.PayLink = { config: CFG, request, check, watch, attach };
const init = () => document.querySelectorAll('[data-paylink]').forEach(el => { if (!el.paylink) el.paylink = attach(el) || true; });
document.readyState === 'loading' ? addEventListener('DOMContentLoaded', init) : init();
})();
