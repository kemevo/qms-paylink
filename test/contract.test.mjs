import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startAnvil, build, call, word } from './helpers.mjs';

const S = build('PayLink').selectors, PAY = S['pay(bytes32,address)'], PAYT = S['payToken(bytes32,address,address,uint256)'];
const T = build('TestToken').selectors;
const REF = '0x' + 'ab'.repeat(32), ZERO = '0x' + '0'.repeat(40);
let a, pl, topic, payer, shop;
const bal = async x => BigInt(await a.rpc('eth_getBalance', [x, 'latest']));
const tokBal = async (t, x) => BigInt(await a.rpc('eth_call', [{ to: t, data: call(T['balanceOf(address)'], x) }, 'latest']));
const fails = tx => assert.rejects(a.rpc('eth_call', [tx, 'latest']));
async function token(name) {
  const t = await a.deploy(name);
  await a.send({ from: payer, to: t, data: call(T['mint(address,uint256)'], payer, 1000n) });
  await a.send({ from: payer, to: t, data: call(T['approve(address,uint256)'], pl, 1000n) });
  return t;
}

before(async () => {
  a = await startAnvil(8600 + (process.pid % 300));
  pl = await a.deploy('PayLink'); [, payer, shop] = a.accounts;
  topic = await a.rpc('web3_sha3', ['0x' + Buffer.from('Paid(bytes32,address,address,address,uint256)').toString('hex')]);
});
after(() => a.stop());

test('native payment reaches the recipient in full and is logged', async () => {
  const before = await bal(shop);
  const r = await a.send({ from: payer, to: pl, value: '0x' + (10n ** 18n).toString(16), data: call(PAY, REF, shop) });
  assert.equal(r.status, '0x1');
  assert.equal(await bal(shop) - before, 10n ** 18n);
  assert.equal(await bal(pl), 0n);
  const log = r.logs.find(l => l.address.toLowerCase() === pl.toLowerCase());
  assert.deepEqual(log.topics, [topic, REF, '0x' + word(payer), '0x' + word(shop)]);
  assert.equal(log.data, '0x' + word(ZERO) + word(10n ** 18n));
});

test('native payment rejects zero value, zero recipient and a recipient that refuses', async () => {
  await fails({ from: payer, to: pl, data: call(PAY, REF, shop) });
  await fails({ from: payer, to: pl, value: '0x1', data: call(PAY, REF, ZERO) });
  const rej = await a.deploy('Rejecter');
  await fails({ from: payer, to: pl, value: '0x1', data: call(PAY, REF, rej) });
});

test('token payment moves exactly the amount and is logged', async () => {
  const t = await token('TestToken');
  const r = await a.send({ from: payer, to: pl, data: call(PAYT, REF, shop, t, 250n) });
  assert.equal(r.status, '0x1');
  assert.equal(await tokBal(t, shop), 250n); assert.equal(await tokBal(t, payer), 750n); assert.equal(await tokBal(t, pl), 0n);
  const log = r.logs.find(l => l.address.toLowerCase() === pl.toLowerCase());
  assert.equal(log.data, '0x' + word(t) + word(250n));
});

test('token payment accepts tokens that return nothing', async () => {
  const t = await token('NoReturnToken');
  assert.equal((await a.send({ from: payer, to: pl, data: call(PAYT, REF, shop, t, 5n) })).status, '0x1');
  assert.equal(await tokBal(t, shop), 5n);
});

test('token payment rejects: no approval, false return, non-contract token, zero amount, sent value', async () => {
  const t = await token('TestToken');
  await fails({ from: shop, to: pl, data: call(PAYT, REF, shop, t, 1n) });
  await fails({ from: payer, to: pl, data: call(PAYT, REF, shop, await token('FalseToken'), 1n) });
  await fails({ from: payer, to: pl, data: call(PAYT, REF, shop, a.accounts[5], 1n) });
  await fails({ from: payer, to: pl, data: call(PAYT, REF, shop, t, 0n) });
  await fails({ from: payer, to: pl, value: '0x1', data: call(PAYT, REF, shop, t, 1n) });
});

test('the contract cannot receive plain transfers', async () => {
  await fails({ from: payer, to: pl, value: '0x1' });
});

test('the page uses the same selectors and event topic as the compiled contract', async () => {
  const { readFileSync } = await import('node:fs');
  const abi = JSON.parse(readFileSync(new URL('../src/abi.json', import.meta.url)));
  assert.equal(abi.pay, PAY); assert.equal(abi.payToken, PAYT); assert.equal(abi.paidTopic, topic);
  for (const [k, sig] of [['approve', 'approve(address,uint256)'], ['allowance', 'allowance(address,address)'], ['balanceOf', 'balanceOf(address)']])
    assert.equal('0x' + abi[k], (await a.rpc('web3_sha3', ['0x' + Buffer.from(sig).toString('hex')])).slice(0, 10));
});

test('a request signed by a real key verifies through the chain, and any change breaks it', async () => {
  const { makeRequest, requestMessage, signedBy } = await import('../src/core.mjs');
  const a = await startAnvil(8961);
  try {
    const cfg = { name: 'Local', chainId: 31337, rpc: a.url, contract: '0x' + 'c'.repeat(40), tokens: [{ symbol: 'ETH', address: null, decimals: 18 }] };
    const [, signer, other] = a.accounts, r = makeRequest(cfg, { to: signer, symbol: 'ETH', amount: '1', note: 'Rent' });
    const hex = '0x' + Buffer.from(requestMessage(cfg, r)).toString('hex');
    const sig = await a.rpc('personal_sign', [hex, signer]).catch(() => a.rpc('eth_sign', [signer, hex]));
    const signed = makeRequest(cfg, { ...r, sig });
    assert.equal(await signedBy(cfg, signed), 'recipient');
    assert.equal(await signedBy(cfg, { ...signed, amount: '2' }), 'invalid');
    assert.equal(await signedBy(cfg, { ...signed, note: 'Refund' }), 'invalid');
    assert.equal(await signedBy(cfg, { ...signed, to: other.toLowerCase() }), 'invalid');
    assert.equal(await signedBy({ ...cfg, chainId: 1 }, signed), 'invalid');
  } finally { a.stop(); }
});

test('a smart account can receive a payment and sign a request through ERC-1271', async () => {
  const { makeRequest, requestMessage, signedBy } = await import('../src/core.mjs');
  const A = build('OwnedAccount').selectors, a2 = await startAnvil(8963);
  try {
    const [, owner, payer2] = a2.accounts, acct = await a2.deploy('OwnedAccount'), pay = await a2.deploy('PayLink');
    await a2.send({ from: owner, to: acct, data: call(A['setOwner(address)'], owner) });
    const cfg = { name: 'Local', chainId: 31337, rpc: a2.url, contract: pay, tokens: [{ symbol: 'ETH', address: null, decimals: 18 }] };
    const r = makeRequest(cfg, { to: acct, symbol: 'ETH', amount: '1', note: 'To a smart account' });
    const sig = await a2.rpc('personal_sign', ['0x' + Buffer.from(requestMessage(cfg, r)).toString('hex'), owner]);
    const signed = makeRequest(cfg, { ...r, sig });
    assert.equal(await signedBy(cfg, signed), 'recipient');
    assert.equal(await signedBy(cfg, { ...signed, amount: '2' }), 'invalid');
    const other = await a2.rpc('personal_sign', ['0x' + Buffer.from(requestMessage(cfg, r)).toString('hex'), payer2]);
    assert.equal(await signedBy(cfg, makeRequest(cfg, { ...r, sig: other })), 'invalid');
    // A long (hash-based style) signature is passed through intact and judged by the account.
    assert.equal(await signedBy(cfg, makeRequest(cfg, { ...r, sig: '0x' + 'ab'.repeat(2144) })), 'invalid');
    const before = BigInt(await a2.rpc('eth_getBalance', [acct, 'latest']));
    await a2.send({ from: payer2, to: pay, value: '0x' + (10n ** 18n).toString(16), data: call(PAY, r.ref, acct) });
    assert.equal(BigInt(await a2.rpc('eth_getBalance', [acct, 'latest'])) - before, 10n ** 18n);
  } finally { a2.stop(); }
});
