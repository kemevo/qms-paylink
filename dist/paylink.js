// PayLink embed: a "Pay with PayLink" button for any web page.
//   <script src="https://<paylink site>/paylink.js"></script>
//   <button data-paylink data-to="0x…" data-amount="2.5" data-token="USDC" data-note="Order 7"></button>
// The button opens the PayLink pay page in a new tab and watches the chain. It fires
// "paylink:update" on every change and "paylink:paid" once the payment is final.
(() => {
const CFG = {"name":"QMS Testnet","chainId":19480,"rpc":"https://rpc.testnet.qms.finance","explorer":"https://testnet.qmsscan.io","faucet":"https://faucet.testnet.qms.finance","currency":"QMS","contract":"0xc947b154660090dc9c3a14dd276883b755684990","tokens":[{"symbol":"QMS","address":null,"decimals":18},{"symbol":"USDC","address":"0xDd4D61DF875cc613E1372c78827a5F4C2741bf11","decimals":6},{"symbol":"USDT","address":"0x5D1386fC130143F92511bC2D18124D3E414ed429","decimals":6}],"demoRecipient":"0x0cAFdaDC962272c83Bf9D2E354efb5333C59eb7A","showUsage":false,"abi":{"pay":"62ee873b","payToken":"5237f0bc","approve":"095ea7b3","allowance":"dd62ed3e","balanceOf":"70a08231","paidTopic":"0x060bb954af967ecb7aa08a0072a7f8fe308ceee2f5d15f4a9d4a5275a5fe79e9"}};
// PayLink core: payment requests as links, payments through the PayLink contract,
// receipts that count only once the block is finalized.
const isAddress = a => /^0x[0-9a-fA-F]{40}$/.test(a || '');
const isHash = h => /^0x[0-9a-fA-F]{64}$/.test(h || '');
const low = s => (s || '').toLowerCase();
const word = v => (typeof v === 'bigint' ? v.toString(16) : v.replace(/^0x/, '').toLowerCase()).padStart(64, '0');
const ZERO = '0x' + '0'.repeat(40);

// Keccak-256, needed for address checksums (EIP-55). Takes bytes, returns hex without 0x.
const M64 = (1n << 64n) - 1n, rol = (x, n) => n ? ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64 : x;
function keccakF(s) {
  let R = 1;
  for (let round = 0; round < 24; round++) {
    const C = [0, 1, 2, 3, 4].map(x => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++) { const D = C[(x + 4) % 5] ^ rol(C[(x + 1) % 5], 1); for (let y = 0; y < 25; y += 5) s[x + y] ^= D; }
    let x = 1, y = 0, cur = s[1];
    for (let t = 0; t < 24; t++) { [x, y] = [y, (2 * x + 3 * y) % 5]; const next = s[x + 5 * y]; s[x + 5 * y] = rol(cur, ((t + 1) * (t + 2) / 2) % 64); cur = next; }
    for (let y5 = 0; y5 < 25; y5 += 5) { const T = s.slice(y5, y5 + 5); for (let i = 0; i < 5; i++) s[y5 + i] = T[i] ^ (~T[(i + 1) % 5] & M64 & T[(i + 2) % 5]); }
    for (let j = 0; j < 7; j++) { R = ((R << 1) ^ ((R >> 7) * 0x71)) % 256; if (R & 2) s[0] ^= 1n << BigInt((1 << j) - 1); }
  }
}
function keccak256(bytes) {
  const rate = 136, padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate), s = Array(25).fill(0n);
  padded.set(bytes); padded[bytes.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  for (let o = 0; o < padded.length; o += rate) {
    for (let i = 0; i < rate; i++) s[i >> 3] ^= BigInt(padded[o + i]) << BigInt(8 * (i & 7));
    keccakF(s);
  }
  let out = '';
  for (let i = 0; i < 32; i++) out += Number((s[i >> 3] >> BigInt(8 * (i & 7))) & 0xffn).toString(16).padStart(2, '0');
  return out;
}
// Mixed-case form of an address: a typo in it no longer passes as a valid address.
function checksum(a) {
  const h = low(a).slice(2), k = keccak256(new TextEncoder().encode(h));
  return '0x' + [...h].map((c, i) => parseInt(k[i], 16) >= 8 ? c.toUpperCase() : c).join('');
}

function parseUnits(s, decimals) {
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${decimals}}))?$`).exec(String(s).trim());
  if (!m) throw new Error(`Enter an amount with at most ${decimals} decimals`);
  const v = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] || '').padEnd(decimals, '0') || '0');
  if (v === 0n) throw new Error('Amount must be more than zero');
  return v;
}
function formatUnits(v, decimals) {
  const d = 10n ** BigInt(decimals), f = (v % d).toString().padStart(decimals, '0').replace(/0+$/, '');
  return (v / d).toString() + (f ? '.' + f : '');
}
function newRef() {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  return '0x' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
const tokenOf = (cfg, symbol) => cfg.tokens.find(t => t.symbol === symbol);

// A request is everything the payer must be able to check: who, what, how much, which reference.
function makeRequest(cfg, { to, symbol, amount, note = '', ref = newRef(), sig = '' }) {
  if (!isAddress(to) || low(to) === ZERO) throw new Error('Enter a valid recipient address');
  if (/[a-f]/.test(to) && /[A-F]/.test(to.slice(2)) && to !== checksum(to)) throw new Error('The recipient address has a typo (its checksum does not match)');
  const token = tokenOf(cfg, symbol);
  if (!token) throw new Error('Unknown token');
  if (!isHash(ref)) throw new Error('Invalid reference');
  note = String(note).trim();
  if (note.length > 120) throw new Error('Note is too long (120 characters at most)');
  // 65 bytes for a plain wallet; smart accounts may use longer ones (hash-based signatures run to a few kilobytes).
  if (sig && !/^0x(?:[0-9a-fA-F]{2}){65,8192}$/.test(sig)) throw new Error('Invalid signature');
  return { to: low(to), symbol, amount: formatUnits(parseUnits(amount, token.decimals), token.decimals), ref: low(ref), note, ...(sig ? { sig: low(sig) } : {}) };
}
const requestQuery = r => new URLSearchParams({ to: r.to, token: r.symbol, amount: r.amount, ref: r.ref, ...(r.note ? { note: r.note } : {}), ...(r.sig ? { sig: r.sig } : {}) }).toString();
function parseRequest(cfg, query) {
  const q = new URLSearchParams(query);
  return makeRequest(cfg, { to: q.get('to'), symbol: q.get('token'), amount: q.get('amount') || '', ref: q.get('ref'), note: q.get('note') || '', sig: q.get('sig') || '' });
}
const units = (cfg, r) => parseUnits(r.amount, tokenOf(cfg, r.symbol).decimals);

// Transactions the payer's wallet must send, in order.
function payTxs(cfg, r, payer, allowance = 0n) {
  const token = tokenOf(cfg, r.symbol), amount = units(cfg, r), txs = [];
  if (!token.address) return [{ kind: 'pay', from: payer, to: cfg.contract, value: '0x' + amount.toString(16), data: '0x' + cfg.abi.pay + word(r.ref) + word(r.to) }];
  if (allowance < amount) txs.push({ kind: 'approve', from: payer, to: token.address, data: '0x' + cfg.abi.approve + word(cfg.contract) + word(amount) });
  txs.push({ kind: 'pay', from: payer, to: cfg.contract, data: '0x' + cfg.abi.payToken + word(r.ref) + word(r.to) + word(token.address) + word(amount) });
  return txs;
}

function decodePaid(cfg, log) {
  if (low(log.address) !== low(cfg.contract) || log.topics?.[0] !== cfg.abi.paidTopic || log.topics.length !== 4 || log.removed) return null;
  const d = log.data.replace(/^0x/, '');
  if (d.length !== 128) return null;
  return { ref: log.topics[1], payer: '0x' + log.topics[2].slice(26), recipient: '0x' + log.topics[3].slice(26), token: '0x' + d.slice(24, 64), amount: BigInt('0x' + d.slice(64)) };
}

// Does this transaction receipt settle this request, and is it final?
function judge(cfg, r, receipt, finalized) {
  if (!receipt) return { status: 'not found' };
  if (receipt.status !== '0x1') return { status: 'failed' };
  const token = low(tokenOf(cfg, r.symbol).address || ZERO), amount = units(cfg, r);
  const paid = receipt.logs.map(l => decodePaid(cfg, l)).filter(Boolean);
  const hit = paid.find(p => p.ref === r.ref && p.recipient === r.to && low(p.token) === token && p.amount === amount);
  if (!hit) return { status: paid.length ? 'different request' : 'not a payment' };
  const block = Number(receipt.blockNumber);
  return { status: block <= finalized ? 'final' : 'awaiting finality', block, blockHash: receipt.blockHash, payer: hit.payer, blocksLeft: Math.max(0, block - finalized) };
}

async function getJson(url, init, { fetchFn = fetch, timeout = 15000, tries = 3, wait = 800 } = {}) {
  const r = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeout) });
  if (r.status === 429 && tries > 0) { await new Promise(f => setTimeout(f, wait)); return getJson(url, init, { fetchFn, timeout, tries: tries - 1, wait: wait * 2 }); }
  const j = await r.json().catch(() => null);
  if (!r.ok && r.status !== 404 || j === null) throw new Error(r.status === 429 ? 'Rate limited, try again shortly' : `Network error (HTTP ${r.status})`);
  return { status: r.status, body: j };
}
async function rpc(cfg, method, params = [], opt) {
  const { body } = await getJson(cfg.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, opt);
  if (body.error) throw new Error(body.error.message || 'RPC error');
  return body.result;
}
async function finalizedBlock(cfg, opt) {
  const b = await rpc(cfg, 'eth_getBlockByNumber', ['finalized', false], opt);
  return b ? Number(b.number) : 0;
}
// The RPC must be the chain this page was built for.
async function checkChain(cfg, opt) {
  if (Number(await rpc(cfg, 'eth_chainId', [], opt)) !== cfg.chainId) throw new Error('The RPC is not serving ' + cfg.name);
}
// Hash and time of a block as the chain reports it now, to show on a final receipt.
async function blockInfo(cfg, number, opt) {
  const b = await rpc(cfg, 'eth_getBlockByNumber', ['0x' + number.toString(16), false], opt);
  return b ? { hash: b.hash, time: Number(b.timestamp) } : null;
}
// A receipt the holder can keep and re-check against any node.
function receiptRecord(cfg, r, tx, v, info) {
  const token = tokenOf(cfg, r.symbol);
  return { tool: 'PayLink', network: cfg.name, chainId: cfg.chainId, contract: cfg.contract, status: v.status, transaction: tx, block: v.block, blockHash: v.blockHash,
    blockTime: info ? new Date(info.time * 1000).toISOString() : null, payer: checksum(v.payer), recipient: checksum(r.to), token: token.address || null, symbol: r.symbol,
    amount: r.amount, amountUnits: units(cfg, r).toString(), reference: r.ref, note: r.note,
    verify: `eth_getTransactionReceipt(${tx}) must show a Paid log from ${cfg.contract} with these values, and eth_getBlockByNumber("finalized") must be at or above block ${v.block} with block ${v.block} having hash ${v.blockHash}.` };
}

// The text the recipient signs. It names every field the payer sees, so none can be changed afterwards.
const requestMessage = (cfg, r) => `PayLink payment request\nNetwork: ${cfg.name} (chain ${cfg.chainId})\nContract: ${cfg.contract}\nPay to: ${checksum(r.to)}\nAmount: ${r.amount} ${r.symbol}\nReference: ${r.ref}\nNote: ${r.note || '-'}`;
function messageHash(msg) {
  const m = new TextEncoder().encode(msg), pre = new TextEncoder().encode('\x19Ethereum Signed Message:\n' + m.length), all = new Uint8Array(pre.length + m.length);
  all.set(pre); all.set(m, pre.length);
  return '0x' + keccak256(all);
}
// Who signed the request: 'recipient', 'invalid', or 'none'. Plain wallets are checked with the chain's
// signature recovery, smart accounts with their own isValidSignature (ERC-1271).
async function signedBy(cfg, r, opt) {
  if (!r.sig) return 'none';
  const hash = messageHash(requestMessage(cfg, r)), sig = r.sig.slice(2);
  let v = sig.length === 130 ? parseInt(sig.slice(128), 16) : 0; if (v && v < 27) v += 27;
  if (v === 27 || v === 28) {
    const out = await rpc(cfg, 'eth_call', [{ to: '0x' + '1'.padStart(40, '0'), data: hash + word(BigInt(v)) + sig.slice(0, 128) }, 'latest'], opt);
    if (out && out.length === 66 && '0x' + out.slice(26) === r.to) return 'recipient';
  }
  if ((await rpc(cfg, 'eth_getCode', [r.to, 'latest'], opt) || '0x') === '0x') return 'invalid';
  try {
    const out = await rpc(cfg, 'eth_call', [{ to: r.to, data: '0x1626ba7e' + hash.slice(2) + word(64n) + word(BigInt(sig.length / 2)) + sig.padEnd(Math.ceil(sig.length / 64) * 64, '0') }, 'latest'], opt);
    return (out || '').startsWith('0x1626ba7e') ? 'recipient' : 'invalid';
  } catch { return 'invalid'; }
}
async function allowance(cfg, token, owner, opt) {
  return BigInt(await rpc(cfg, 'eth_call', [{ to: token, data: '0x' + cfg.abi.allowance + word(owner) + word(cfg.contract) }, 'latest'], opt));
}
async function balance(cfg, token, owner, opt) {
  return BigInt(token ? await rpc(cfg, 'eth_call', [{ to: token, data: '0x' + cfg.abi.balanceOf + word(owner) }, 'latest'], opt) : await rpc(cfg, 'eth_getBalance', [owner, 'latest'], opt));
}

// Second opinion from the explorer: 'agrees', 'disagrees', 'behind' (it has not indexed the transaction yet,
// which is normal for a few seconds after a payment) or 'unavailable'. Only 'agrees' counts as agreement.
async function explorerView(cfg, tx, block, opt) {
  if (!cfg.explorer) return 'unavailable';
  try {
    const g = await getJson(`${cfg.explorer}/api/v2/transactions/${tx}`, {}, opt);
    if (g.status === 404 || g.body.status == null || g.body.block_number == null) return 'behind';
    return g.body.status === 'ok' && g.body.block_number === block ? 'agrees' : 'disagrees';
  } catch { return 'unavailable'; }
}

async function checkReceipt(cfg, r, tx, opt) {
  if (!isHash(tx)) throw new Error('Invalid transaction hash');
  const [receipt, fin] = await Promise.all([rpc(cfg, 'eth_getTransactionReceipt', [tx], opt), finalizedBlock(cfg, opt)]);
  const v = judge(cfg, r, receipt, fin);
  if (v.status !== 'final' && v.status !== 'awaiting finality') return v;
  const explorer = await explorerView(cfg, tx, v.block, opt);
  if (explorer === 'behind') return { ...v, status: v.status === 'final' ? 'awaiting explorer' : v.status, explorer };
  return explorer === 'disagrees' ? { ...v, status: 'sources disagree', explorer } : { ...v, explorer };
}

// All payments made against a reference. The explorer lists them, the RPC confirms each one.
async function findPayments(cfg, r, opt) {
  if (!cfg.explorer) return [];
  const u = `${cfg.explorer}/api?module=logs&action=getLogs&fromBlock=0&toBlock=latest&address=${cfg.contract}&topic0=${cfg.abi.paidTopic}&topic1=${r.ref}&topic0_1_opr=and`;
  const { body } = await getJson(u, {}, opt);
  const txs = [...new Set((Array.isArray(body.result) ? body.result : []).map(l => l.transactionHash).filter(isHash))].slice(0, 20);
  const out = [];
  for (const tx of txs) { const v = await checkReceipt(cfg, r, tx, opt); if (v.payer) out.push({ tx, ...v }); }
  return out;
}

// Public usage numbers, straight from the contract's Paid events. An address is not a person.
function usageStats(cfg, logs) {
  const paid = logs.map(l => ({ ...decodePaid(cfg, l), block: Number(l.blockNumber), time: Number(l.timeStamp || 0) })).filter(p => p.payer);
  const count = f => new Set(paid.map(f)).size, per = {};
  for (const p of paid) per[p.payer] = (per[p.payer] || 0) + 1;
  const bySymbol = {};
  for (const p of paid) { const t = cfg.tokens.find(t => low(t.address || ZERO) === low(p.token)); const k = t ? t.symbol : 'other'; bySymbol[k] = (bySymbol[k] || 0) + 1; }
  return { payments: paid.length, payers: count(p => p.payer), recipients: count(p => p.recipient), twoSided: paid.filter(p => p.payer !== p.recipient).length,
    repeatPayers: Object.values(per).filter(n => n > 1).length, bySymbol, lastBlock: paid.reduce((m, p) => Math.max(m, p.block), 0), lastTime: paid.reduce((m, p) => Math.max(m, p.time), 0) };
}
async function fetchUsage(cfg, opt) {
  const { body } = await getJson(`${cfg.explorer}/api?module=logs&action=getLogs&fromBlock=0&toBlock=latest&address=${cfg.contract}&topic0=${cfg.abi.paidTopic}`, {}, opt);
  const logs = Array.isArray(body.result) ? body.result : [];
  return { ...usageStats(cfg, logs), capped: logs.length >= 1000 };
}

// Payments an address made and received, newest first, each with what a receipt link needs.
function historyRows(cfg, address, logs) {
  const me = low(address), seen = new Set(), rows = [];
  for (const l of logs) {
    const p = decodePaid(cfg, l), key = l.transactionHash + ':' + l.logIndex;
    if (!p || seen.has(key) || (p.payer !== me && p.recipient !== me)) continue;
    seen.add(key);
    const t = cfg.tokens.find(t => low(t.address || ZERO) === low(p.token));
    if (!t) continue; // a token this page does not list cannot be shown as an amount
    rows.push({ tx: l.transactionHash, block: Number(l.blockNumber), time: Number(l.timeStamp || 0), direction: p.payer === me ? (p.recipient === me ? 'self' : 'paid') : 'received',
      other: p.payer === me ? p.recipient : p.payer, request: { to: p.recipient, symbol: t.symbol, amount: formatUnits(p.amount, t.decimals), ref: p.ref, note: '' } });
  }
  return rows.sort((a, b) => b.block - a.block);
}
async function fetchHistory(cfg, address, opt) {
  if (!isAddress(address)) throw new Error('Enter a valid address');
  const base = `${cfg.explorer}/api?module=logs&action=getLogs&fromBlock=0&toBlock=latest&address=${cfg.contract}&topic0=${cfg.abi.paidTopic}`, who = '0x' + word(address);
  const [a, b] = await Promise.all([getJson(`${base}&topic2=${who}&topic0_2_opr=and`, {}, opt), getJson(`${base}&topic3=${who}&topic0_3_opr=and`, {}, opt)]);
  const list = x => Array.isArray(x.body.result) ? x.body.result : [];
  return historyRows(cfg, address, [...list(a), ...list(b)]);
}

const SITE = null || new URL(document.currentScript.src).origin + '/';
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
