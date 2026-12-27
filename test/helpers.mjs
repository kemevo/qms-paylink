import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export const build = n => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
import { existsSync } from 'node:fs';
const bin = 'node_modules/@foundry-rs/anvil-linux-amd64/bin/anvil';
const ANVIL = process.env.ANVIL || ['../', '../../'].map(d => fileURLToPath(new URL(d + bin, import.meta.url))).find(existsSync) || 'anvil';

export async function startAnvil(port) {
  const p = spawn(ANVIL, ['--port', String(port), '--silent'], { stdio: 'ignore', env: { ...process.env, NO_PROXY: '*' } });
  const url = `http://127.0.0.1:${port}`;
  const rpc = async (method, params = []) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data });
    return j.result;
  };
  for (let i = 0; ; i++) { try { await rpc('eth_chainId'); break; } catch (e) { if (i > 100) throw e; await new Promise(f => setTimeout(f, 50)); } }
  const accounts = await rpc('eth_accounts');
  const send = async tx => {
    const hash = await rpc('eth_sendTransaction', [{ gas: '0x2dc6c0', ...tx }]);
    for (let i = 0; i < 200; i++) {
      const r = await rpc('eth_getTransactionReceipt', [hash]);
      if (r) return r;
      await new Promise(f => setTimeout(f, 10));
    }
    throw new Error('No receipt');
  };
  const deploy = async name => (await send({ from: accounts[0], data: build(name).bytecode })).contractAddress;
  return { url, rpc, accounts, send, deploy, stop: () => p.kill() };
}
export const word = v => (typeof v === 'bigint' || typeof v === 'number' ? BigInt(v).toString(16) : v.replace(/^0x/, '').toLowerCase()).padStart(64, '0');
export const call = (selector, ...args) => '0x' + selector.replace(/^0x/, '') + args.map(word).join('');
