// End-to-end run in a real browser against a local anvil chain.
// PLAYWRIGHT=/path/to/playwright/index.mjs node test/e2e.mjs
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startAnvil, build, call } from './helpers.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');

const a = await startAnvil(8950), T = build('TestToken').selectors;
const [, payer, shop] = a.accounts;
const pl = await a.deploy('PayLink'), tk = await a.deploy('TestToken');
await a.send({ from: payer, to: tk, data: call(T['mint(address,uint256)'], payer, 10_000_000n) });
const dir = mkdtempSync(join(tmpdir(), 'paylink-')), page0 = join(dir, 'index.html');
writeFileSync(join(dir, 'cfg.json'), JSON.stringify({ name: 'Local chain', chainId: 31337, rpc: a.url, explorer: null, faucet: null, currency: 'ETH', contract: pl,
  tokens: [{ symbol: 'ETH', address: null, decimals: 18 }, { symbol: 'TUSD', address: tk, decimals: 6 }] }));
execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url)), join(dir, 'cfg.json'), page0, join(dir, 'deploy.html')]);

const b = await chromium.launch({ args: ['--no-proxy-server'] });
const ctx = await b.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
// A stand-in wallet: starts on the wrong chain, signs with an unlocked anvil account.
await ctx.addInitScript(({ url, payer }) => {
  let chain = '0x1'; window.walletReject = false;
  window.ethereum = { request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts') return [payer];
    if (method === 'eth_chainId') return chain;
    if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; return null; }
    if (method === 'eth_sendTransaction' && window.walletReject) throw Object.assign(new Error('User rejected'), { code: 4001 });
    const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
    if (r.error) throw new Error(r.error.message); return r.result;
  } };
}, { url: a.url, payer });
const p = await ctx.newPage(), errors = [];
p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
const bal = async x => BigInt(await a.rpc('eth_getBalance', [x, 'latest']));
const tokBal = async x => BigInt(await a.rpc('eth_call', [{ to: tk, data: call(T['balanceOf(address)'], x) }, 'latest']));
const text = sel => p.innerText(sel);
async function request(amount, token, note) {
  await p.goto('file://' + page0); await p.fill('#to', shop); await p.fill('#amt', amount); await p.selectOption('#tok', token); await p.fill('#note', note);
  await p.click('#f button'); return p.inputValue('#url');
}
const step = async (name, f) => { await f(); console.log('ok', name); };

try {
  let link, receipt;
  await step('create a request and open its link', async () => {
    link = await request('1.5', 'ETH', 'Order <b>#7</b>');
    await p.goto(link); await p.reload();
    assert.match(await text('#v'), /1\.5 ETH/); assert.match(await text('#v'), /Order <b>#7<\/b>/, 'note is shown as text, not HTML');
  });
  await step('cancelling in the wallet leaves the page usable', async () => {
    await p.evaluate(() => { window.walletReject = true; }); await p.click('#pay');
    await p.waitForFunction(() => document.querySelector('#msg').innerText.includes('cancelled'));
    await p.evaluate(() => { window.walletReject = false; }); assert.equal(await p.isEnabled('#pay'), true);
  });
  await step('native payment arrives and the receipt waits for finality', async () => {
    const before = await bal(shop); await p.click('#pay');
    await p.waitForFunction(() => location.hash.startsWith('#receipt'));
    await p.waitForFunction(() => document.querySelector('#st')?.innerText.includes('not final yet'));
    assert.equal(await bal(shop) - before, 15n * 10n ** 17n); receipt = p.url();
  });
  await step('the receipt turns final by itself once the block is finalized', async () => {
    await a.rpc('anvil_mine', ['0x60']);
    await p.waitForFunction(() => document.querySelector('#st')?.innerText.includes('Paid and final'), null, { timeout: 15000 });
    assert.match(await text('#st'), new RegExp(payer, 'i'));
  });
  await step('the final receipt shows the block hash and offers a download that matches the chain', async () => {
    const hash = /0x[0-9a-f]{64}/.exec((await text('#st')).split(/block hash/i)[1])[0];
    const rec = JSON.parse(await p.evaluate(async () => (await fetch(document.querySelector('#dl a').href)).text()));
    const onChain = await a.rpc('eth_getBlockByNumber', ['0x' + rec.block.toString(16), false]);
    assert.equal(hash, onChain.hash); assert.equal(rec.blockHash, onChain.hash); assert.equal(rec.status, 'final'); assert.equal(rec.amount, '1.5');
    assert.equal(rec.payer.toLowerCase(), payer.toLowerCase()); assert.notEqual(rec.payer, rec.payer.toLowerCase(), 'addresses carry a checksum');
  });
  await step('the note is marked as unverified', async () => {
    await p.goto(link); await p.reload(); assert.match(await text('#v'), /Not verified/);
  });
  await step('the receiving wallet signs a request; a changed link is caught and cannot be paid', async () => {
    await p.goto('file://' + page0); await p.reload(); await p.fill('#to', payer); await p.fill('#amt', '0.2'); await p.selectOption('#tok', 'ETH'); await p.fill('#note', 'Rent');
    await p.click('#f button'); await p.click('#sign');
    await p.waitForFunction(() => document.querySelector('#msg').innerText.includes('Signed'));
    const signed = await p.inputValue('#url'); assert.match(signed, /sig=0x[0-9a-f]{130}/);
    await p.goto(signed); await p.reload();
    await p.waitForFunction(() => document.querySelector('#sig').innerText.includes('Signed by the receiving wallet')); assert.equal(await p.isVisible('#pay'), true);
    await p.goto(signed.replace('#pay?', '#receipt?') + '&tx=0x' + '1'.repeat(64)); await p.reload();
    await p.waitForFunction(() => document.querySelector('#rsig').innerText.includes('signed by the receiving wallet'));
    for (const forged of [signed.replace('amount=0.2', 'amount=20'), signed.replace('note=Rent', 'note=Refund'), signed.replace(payer.toLowerCase(), shop.toLowerCase())]) {
      await p.goto(forged); await p.reload();
      await p.waitForFunction(() => document.querySelector('#sig').innerText.includes('does not match')); assert.equal(await p.isVisible('#pay'), false);
    }
    await p.goto(link); await p.reload(); await p.waitForFunction(() => document.querySelector('#sig').innerText.includes('Not signed'));
  });
  await step('only the receiving wallet can sign', async () => {
    await request('1', 'ETH', ''); await p.click('#sign');
    await p.waitForFunction(() => document.querySelector('#msg').innerText.includes('Only the receiving wallet'));
  });
  await step('a receipt link with a changed amount is refused', async () => {
    await p.goto(receipt.replace('amount=1.5', 'amount=150')); await p.reload();
    await p.waitForFunction(() => document.querySelector('#st')?.innerText.includes('Not a payment for this request'));
  });
  await step('token payment approves, pays and moves exactly the amount', async () => {
    await p.goto(await request('2.5', 'TUSD', '')); await p.reload(); await p.click('#pay');
    await p.waitForFunction(() => location.hash.startsWith('#receipt'));
    await p.waitForFunction(() => /Paid/.test(document.querySelector('#st')?.innerText || ''));
    assert.equal(await tokBal(shop), 2_500_000n); assert.equal(await tokBal(pl), 0n);
  });
  await step('paying more than the wallet holds is stopped before the wallet opens', async () => {
    await p.goto(await request('99', 'TUSD', '')); await p.reload(); await p.click('#pay');
    await p.waitForFunction(() => document.querySelector('#msg').innerText.includes('does not hold'));
  });
  await step('a broken link is refused', async () => {
    await p.goto('file://' + page0 + '#pay?to=0x123&token=ETH&amount=1&ref=0x00'); await p.reload();
    await p.waitForFunction(() => document.querySelector('#msg').innerText.includes('not valid'));
  });
  await step('the deploy page creates a working contract', async () => {
    await p.goto('file://' + join(dir, 'deploy.html')); await p.click('#go');
    await p.waitForFunction(() => document.querySelector('#out').innerText.includes('Switch your wallet'));
    await p.evaluate(c => window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: c }] }), '0x7a69'); await p.click('#go');
    await p.waitForFunction(() => document.querySelector('#out').innerText.startsWith('Deployed'));
    const addr = /address: (0x[0-9a-fA-F]{40})/.exec(await text('#out'))[1];
    assert.equal(await a.rpc('eth_getCode', [addr, 'latest']), await a.rpc('eth_getCode', [pl, 'latest']));
  });
  assert.deepEqual(errors, [], 'no page errors');
  await p.goto(receipt); await p.reload(); await p.waitForFunction(() => document.querySelector('#st')?.innerText.includes('Paid and final'));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  console.log('all passed');
} catch (e) { console.error('FAILED', e.message, '\npage message:', await text('#msg').catch(() => ''), '\nerrors:', errors); process.exitCode = 1; }
finally { await b.close(); a.stop(); }
