// node scripts/build.mjs [config file] [output file]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = f => new URL('../' + f, import.meta.url);
const cfgFile = process.argv[2] || new URL('../config/qms-testnet.json', import.meta.url);
const cfg = { ...JSON.parse(readFileSync(cfgFile)), abi: JSON.parse(readFileSync(at('src/abi.json'))) };
const core = readFileSync(at('src/core.mjs'), 'utf8').replace(/^export /gm, '');
const html = readFileSync(at('src/page.html'), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(cfg)).replace('/*CORE*/', () => core);
const out = process.argv[3] || new URL('../dist/index.html', import.meta.url);
mkdirSync(at('dist'), { recursive: true });
writeFileSync(out, html);
const bytecode = JSON.parse(readFileSync(at('build/PayLink.json'))).bytecode;
const { abi, ...net } = cfg;
writeFileSync(process.argv[4] || at('dist/deploy.html'), readFileSync(at('src/deploy.html'), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(net)).replace('/*BYTECODE*/', () => bytecode));
console.log('built', String(out));
