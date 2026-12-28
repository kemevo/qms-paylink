import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUnits, formatUnits, makeRequest, requestQuery, parseRequest, payTxs, decodePaid, judge, checkReceipt, findPayments } from '../src/core.mjs';
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), C = '0x' + 'c'.repeat(40), TK = '0x' + 'd'.repeat(40);
const REF = '0x' + '12'.repeat(32), H = '0x' + '34'.repeat(32), TOPIC = '0x' + '56'.repeat(32);
const cfg = { rpc: 'rpc', explorer: 'https://ex', contract: C, tokens: [{ symbol: 'QMS', address: null, decimals: 18 }, { symbol: 'USDC', address: TK, decimals: 6 }],
  abi: { pay: '62ee873b', payToken: '5237f0bc', approve: '095ea7b3', allowance: 'dd62ed3e', balanceOf: '70a08231', paidTopic: TOPIC } };
const pad = a => '0x' + a.slice(2).padStart(64, '0');
const log = (o = {}) => ({ address: C, topics: [TOPIC, REF, pad(A), pad(B)], data: '0x' + '0'.repeat(64) + (15n * 10n ** 17n).toString(16).padStart(64, '0'), ...o });
const req = makeRequest(cfg, { to: B, symbol: 'QMS', amount: '1.5', ref: REF, note: 'Order #7 & more' });
const BH = '0x' + '78'.repeat(32);
const rc = (o = {}) => ({ status: '0x1', blockNumber: '0x64', blockHash: BH, logs: [log()], ...o });

test('amounts respect token decimals', () => {
  assert.equal(parseUnits('1.5', 6), 1500000n); assert.equal(formatUnits(1500000n, 6), '1.5');
  assert.throws(() => parseUnits('1.1234567', 6)); assert.throws(() => parseUnits('0', 6)); assert.throws(() => parseUnits('1e3', 18)); assert.throws(() => parseUnits('-1', 18));
});
test('a request survives the link round trip unchanged', () => {
  assert.deepEqual(parseRequest(cfg, requestQuery(req)), req);
});
test('bad links are refused', () => {
  const q = o => new URLSearchParams({ to: B, token: 'QMS', amount: '1', ref: REF, ...o }).toString();
  for (const bad of [{ to: '0x12' }, { to: '0x' + '0'.repeat(40) }, { token: 'FAKE' }, { amount: 'abc' }, { ref: '0x12' }, { note: 'x'.repeat(121) }])
    assert.throws(() => parseRequest(cfg, q(bad)), JSON.stringify(bad));
});
test('native payment is one transaction carrying the exact value', () => {
  const [t, ...rest] = payTxs(cfg, req, A);
  assert.equal(rest.length, 0); assert.equal(t.to, C); assert.equal(BigInt(t.value), 15n * 10n ** 17n);
  assert.equal(t.data, '0x62ee873b' + REF.slice(2) + B.slice(2).padStart(64, '0'));
});
test('token payment approves only when the allowance is short', () => {
  const r = makeRequest(cfg, { to: B, symbol: 'USDC', amount: '2', ref: REF });
  assert.deepEqual(payTxs(cfg, r, A, 0n).map(t => t.kind), ['approve', 'pay']);
  assert.deepEqual(payTxs(cfg, r, A, 2000000n).map(t => t.kind), ['pay']);
  const [ap, pay] = payTxs(cfg, r, A, 0n);
  assert.equal(ap.to, TK); assert.ok(ap.data.endsWith((2000000n).toString(16).padStart(64, '0'))); assert.equal(pay.value, undefined);
});
test('receipt verdicts', () => {
  assert.equal(judge(cfg, req, rc(), 100).status, 'final');
  assert.deepEqual(judge(cfg, req, rc(), 98), { status: 'awaiting finality', block: 100, blockHash: BH, payer: A, blocksLeft: 2 });
  assert.equal(judge(cfg, req, null, 100).status, 'not found');
  assert.equal(judge(cfg, req, rc({ status: '0x0' }), 100).status, 'failed');
  assert.equal(judge(cfg, req, rc({ logs: [] }), 100).status, 'not a payment');
});
test('a payment with any field changed does not settle the request', () => {
  const other = [{ topics: [TOPIC, '0x' + '99'.repeat(32), pad(A), pad(B)] }, { topics: [TOPIC, REF, pad(A), pad(A)] },
    { data: '0x' + '0'.repeat(64) + (1n).toString(16).padStart(64, '0') }, { data: '0x' + TK.slice(2).padStart(64, '0') + (15n * 10n ** 17n).toString(16).padStart(64, '0') }];
  for (const o of other) assert.equal(judge(cfg, req, rc({ logs: [log(o)] }), 100).status, 'different request');
  assert.equal(judge(cfg, req, rc({ logs: [log({ address: A })] }), 100).status, 'not a payment', 'a look-alike contract is ignored');
  assert.equal(decodePaid(cfg, log({ removed: true })), null);
});
const net = ({ ex = { status: 'ok', block_number: 100 }, exDown = false, fin = '0x64', logs = [{ transactionHash: H }] } = {}) => ({ fetchFn: async (url, o) => {
  if (url === 'rpc') { const m = JSON.parse(o.body).method; return { ok: true, status: 200, json: async () => ({ result: m === 'eth_getTransactionReceipt' ? rc() : { number: fin } }) }; }
  if (url.includes('module=logs')) return { ok: true, status: 200, json: async () => ({ result: logs }) };
  if (exDown) return { ok: false, status: 500, json: async () => null };
  return { ok: !!ex, status: ex ? 200 : 404, json: async () => ex || {} };
} });
test('the explorer can veto but its silence is not agreement', async () => {
  assert.deepEqual([(await checkReceipt(cfg, req, H, net())).status, (await checkReceipt(cfg, req, H, net())).explorer], ['final', 'agrees']);
  const late = await checkReceipt(cfg, req, H, net({ ex: null }));
  assert.deepEqual([late.status, late.explorer], ['awaiting explorer', 'behind'], 'an explorer that has not indexed the payment yet is waited for, not treated as a conflict');
  assert.equal((await checkReceipt(cfg, req, H, net({ ex: { status: null, block_number: null } }))).status, 'awaiting explorer');
  assert.equal((await checkReceipt(cfg, req, H, net({ ex: { status: 'error', block_number: 100 } }))).status, 'sources disagree');
  assert.equal((await checkReceipt(cfg, req, H, net({ ex: { status: 'ok', block_number: 99 } }))).status, 'sources disagree');
  const down = await checkReceipt(cfg, req, H, net({ exDown: true }));
  assert.deepEqual([down.status, down.explorer], ['final', 'unavailable']);
  assert.equal((await checkReceipt(cfg, req, H, net({ fin: '0x63' }))).status, 'awaiting finality');
});
test('payments are found by reference and each is confirmed', async () => {
  const p = await findPayments(cfg, req, net());
  assert.equal(p.length, 1); assert.equal(p[0].tx, H); assert.equal(p[0].status, 'final');
  assert.deepEqual(await findPayments(cfg, req, net({ logs: [] })), []);
  assert.deepEqual(await findPayments(cfg, req, net({ logs: 'junk' })), []);
});

import { keccak256, checksum, receiptRecord } from '../src/core.mjs';
test('keccak and address checksums match the published vectors', () => {
  const enc = s => new TextEncoder().encode(s);
  assert.equal(keccak256(enc('')), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal('0x' + keccak256(enc('Paid(bytes32,address,address,address,uint256)')), '0x060bb954af967ecb7aa08a0072a7f8fe308ceee2f5d15f4a9d4a5275a5fe79e9');
  assert.equal(keccak256(enc('a'.repeat(300))).length, 64);
  for (const a of ['0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB', '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'])
    assert.equal(checksum(a.toLowerCase()), a);
});
test('a mistyped mixed-case address is refused, lower case and correct checksum pass', () => {
  const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', base = { symbol: cfg.tokens[0].symbol, amount: '1' };
  assert.equal(makeRequest(cfg, { ...base, to: good }).to, good.toLowerCase());
  assert.equal(makeRequest(cfg, { ...base, to: good.toLowerCase() }).to, good.toLowerCase());
  assert.throws(() => makeRequest(cfg, { ...base, to: good.replace('5aA', '5Aa') }), /typo/);
});
test('the downloadable receipt carries what is needed to re-check it', () => {
  const rec = receiptRecord(cfg, req, H, { status: 'final', block: 100, blockHash: '0x' + 'e'.repeat(64), payer: '0x' + 'a'.repeat(40) }, { time: 1800000000 });
  assert.equal(rec.reference, req.ref); assert.equal(rec.block, 100); assert.equal(rec.chainId, cfg.chainId); assert.equal(rec.blockTime, '2027-01-15T08:00:00.000Z');
  assert.match(rec.verify, /finalized/);
});

import { signedBy, requestMessage, messageHash } from '../src/core.mjs';
test('the signed text names every field, and the hash follows the personal_sign rule', () => {
  const c = { ...cfg, name: 'QMS Testnet', chainId: 19480 }, m = requestMessage(c, req);
  for (const part of ['19480', c.contract, '1.5 QMS', REF, 'Order #7 & more']) assert.ok(m.includes(part), part);
  assert.notEqual(requestMessage(c, req), requestMessage(c, { ...req, amount: '15' }));
  assert.equal(messageHash('hello'), '0x50b2c43fd39106bafbba0da34fc430e1f91e3c96ea2acee2bc34119f92b37750');
});
test('signature check: recipient, someone else, no signature, malformed', async () => {
  const sig = '0x' + '1'.repeat(128) + '1c', signed = makeRequest(cfg, { ...req, sig });
  const net = recovered => ({ fetchFn: async (u, o) => { const b = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ result: b.method === 'eth_getCode' ? '0x' : pad(recovered) }) }; } });
  assert.equal(await signedBy(cfg, signed, net(B)), 'recipient');
  assert.equal(await signedBy(cfg, signed, net(A)), 'invalid');
  assert.equal(await signedBy(cfg, req, net(B)), 'none');
  assert.throws(() => makeRequest(cfg, { ...req, sig: '0x1234' }), /signature/);
  assert.deepEqual(parseRequest(cfg, requestQuery(signed)), signed);
});

test('the built server library reports paid only for a final, exact payment', async () => {
  const { verifyPayment, config } = await import('../dist/paylink-verify.js');
  const amount = '1.5', ref = REF, to = B, token = config.tokens[0].symbol;
  const paidLog = { address: config.contract, topics: [config.abi.paidTopic, REF, pad(A), pad(B)], data: '0x' + '0'.repeat(64) + (15n * 10n ** 17n).toString(16).padStart(64, '0') };
  const fake = fin => ({ fetchFn: async (url, o) => {
    if (url === config.rpc) { const m = JSON.parse(o.body).method; return { ok: true, status: 200, json: async () => ({ result: m === 'eth_getTransactionReceipt' ? { status: '0x1', blockNumber: '0x64', blockHash: BH, logs: [paidLog] } : { number: fin } }) }; }
    if (url.includes('module=logs')) return { ok: true, status: 200, json: async () => ({ result: [{ transactionHash: H }] }) };
    return { ok: true, status: 200, json: async () => ({ status: 'ok', block_number: 100 }) };
  } });
  assert.equal((await verifyPayment({ to, token, amount, ref }, fake('0x64'))).paid, true);
  const early = await verifyPayment({ to, token, amount, ref }, fake('0x63'));
  assert.deepEqual([early.paid, early.status], [false, 'awaiting finality']);
  assert.equal((await verifyPayment({ to, token, amount: '15', ref }, fake('0x64'))).status, 'not paid');
});

import { usageStats } from '../src/core.mjs';
test('usage numbers count addresses honestly', () => {
  const l = (payer, to, o = {}) => ({ ...log({ topics: [TOPIC, REF, pad(payer), pad(to)] }), blockNumber: '0x10', timeStamp: '0x64', ...o });
  const u = usageStats(cfg, [l(A, A), l(A, B), l(B, A, { blockNumber: '0x20' }), l(A, B, { address: TK }), { junk: true, topics: [] }]);
  assert.deepEqual({ ...u, bySymbol: undefined }, { payments: 3, payers: 2, recipients: 2, twoSided: 2, repeatPayers: 1, bySymbol: undefined, lastBlock: 32, lastTime: 100 });
  assert.deepEqual(u.bySymbol, { QMS: 3 });
});

import { historyRows } from '../src/core.mjs';
test('payment history lists what an address paid and received, newest first, without duplicates', () => {
  const l = (payer, to, block, i, o = {}) => ({ ...log({ topics: [TOPIC, REF, pad(payer), pad(to)] }), blockNumber: '0x' + block.toString(16), timeStamp: '0x64', transactionHash: '0x' + String(i).repeat(64), logIndex: '0x0', ...o });
  const logs = [l(A, B, 10, 1), l(B, A, 30, 2), l(A, A, 20, 3), l(B, C, 40, 4), l(A, B, 10, 1), l(A, B, 50, 5, { address: TK })];
  const rows = historyRows(cfg, A.toUpperCase().replace('0X', '0x'), logs);
  assert.deepEqual(rows.map(r => [r.direction, r.block]), [['received', 30], ['self', 20], ['paid', 10]]);
  assert.deepEqual(rows[2].request, { to: B, symbol: 'QMS', amount: '1.5', ref: REF, note: '' });
  assert.equal(judge(cfg, makeRequest(cfg, rows[2].request), rc(), 100).status, 'final', 'a row rebuilds a request its receipt accepts');
});
