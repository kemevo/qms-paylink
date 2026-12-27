// Compiles the contracts and writes build/*.json (abi, bytecode, selectors).
import solc from 'solc';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = f => new URL('../' + f, import.meta.url);
const sources = Object.fromEntries(['PayLink.sol', 'TestToken.sol'].map(f => [f, { content: readFileSync(at('contracts/' + f), 'utf8') }]));
const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources,
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.methodIdentifiers'] } } },
})));
const errs = (out.errors || []).filter(e => e.severity === 'error');
for (const e of out.errors || []) console.error(e.formattedMessage);
if (errs.length) process.exit(1);
mkdirSync(at('build'), { recursive: true });
for (const file of Object.values(out.contracts)) for (const [name, c] of Object.entries(file))
  writeFileSync(at(`build/${name}.json`), JSON.stringify({ abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, selectors: c.evm.methodIdentifiers }, null, 1));
console.log('compiled', solc.version());
