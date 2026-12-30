// node scripts/build.mjs [config file] [output file]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const at = f => new URL('../' + f, import.meta.url);
const cfgFile = process.argv[2] || new URL('../config/qms-testnet.json', import.meta.url);
const cfg = { ...JSON.parse(readFileSync(cfgFile)), abi: JSON.parse(readFileSync(at('src/abi.json'))) };
const core = readFileSync(at('src/core.mjs'), 'utf8').replace(/^export /gm, '');
const html = readFileSync(at('src/page.html'), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(cfg)).replace('/*CORE*/', () => core).replace('/*NAV*/', () => process.argv[2] ? '' : '<a href="#history">My payments</a>' + (cfg.showUsage ? '<a href="#stats">Usage</a>' : '') + '<a href="shop">Demo shop for developers</a>').replace('/*FOOT*/', () => process.argv[2] ? '' : readFileSync(at('src/footer.html'), 'utf8').trim());
const out = process.argv[3] || new URL('../dist/index.html', import.meta.url);
mkdirSync(at('dist'), { recursive: true });
writeFileSync(out, html);
const bytecode = JSON.parse(readFileSync(at('build/PayLink.json'))).bytecode;
const { abi, ...net } = cfg;
writeFileSync(process.argv[4] || at('dist/deploy.html'), readFileSync(at('src/deploy.html'), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(net)).replace('/*BYTECODE*/', () => bytecode));
// Embeddable button, server-side verification library and the demo shop. Only built for the default config.
if (!process.argv[2]) {
  const fill = f => readFileSync(at(f), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(cfg)).replace('/*CORE*/', () => core);
  writeFileSync(at('dist/paylink.js'), fill('src/embed.js').replace('/*SITE*/', () => JSON.stringify(cfg.site || null)));
  writeFileSync(at('dist/paylink-verify.js'), readFileSync(at('src/verify.js'), 'utf8').replace('/*CONFIG*/', () => JSON.stringify(cfg)).replace('/*CORE*/', () => readFileSync(at('src/core.mjs'), 'utf8')));
  writeFileSync(at('dist/shop.html'), readFileSync(at('src/shop.html'), 'utf8').replace('/*DEMO_TO*/', () => JSON.stringify(cfg.demoRecipient || '')));
}
console.log('built', String(out));
