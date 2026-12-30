# PayLink for QMS

Ask for a payment on QMS Testnet with a link. The payer pays from their wallet through a small contract, and both sides get a receipt page that says "Paid and final" only when the payment's block is finalized and the RPC and the explorer agree.

Unofficial community tool. Testnet only. Not audited.

- App: https://paylink.melo-node.workers.dev
- Contract on QMS Testnet (chain 19480): [`0xc947b154660090dc9c3a14dd276883b755684990`](https://testnet.qmsscan.io/address/0xc947b154660090dc9c3a14dd276883b755684990), source verified on QMSScan (solc 0.8.39, optimizer 200 runs, EVM version paris).

## How it works

1. **Request.** The recipient fills in address, amount, token (QMS, USDC, USDT) and an optional note. The page turns this into a link. Nothing is sent on chain. The recipient can sign the request with their wallet (a free message signature, no transaction).
2. **Pay.** The payer opens the link, checks the details, connects a wallet and pays. `PayLink.pay` (native coin) or `PayLink.payToken` (ERC-20, after an approval) forwards the funds straight to the recipient and emits `Paid(ref, payer, recipient, token, amount)`.
3. **Receipt.** The receipt page reads the transaction from the RPC, checks that the `Paid` event matches the request in every field, compares with the explorer, and waits for the `finalized` block to reach the payment's block. A final receipt shows the block hash and time and can be downloaded as JSON with the steps to re-check it against any node.

The contract holds no funds, has no owner, no fee and no upgrade path.

## My payments

`#history` lists the payments an address made and received through PayLink, read from the contract's events in the visitor's browser, each with a link to its receipt. Tokens the page does not list are left out.

## Usage numbers

`#stats` on the app counts payments, paying and receiving addresses, two-sided payments and repeat payers from the contract's `Paid` events, in the visitor's browser. An address is not a person, and the numbers include the developers' own test payments.

## For other apps

Any web page can take a payment with one script tag and one button:

```html
<script src="https://paylink.melo-node.workers.dev/paylink.js"></script>
<button data-paylink data-to="0x…" data-amount="0.5" data-token="USDC" data-note="Sticker pack"></button>
<script>
  addEventListener('paylink:paid', e => showOrderConfirmed(e.detail)); // tx, block, payer, receiptUrl, request
</script>
```

The button opens the pay page in a new tab, watches the chain and fires `paylink:update` on each change and `paylink:paid` once the payment is final. `PayLink.request`, `PayLink.check`, `PayLink.watch` and `PayLink.attach` are there for custom flows. Pass `data-ref` (32 bytes, hex) to tie the payment to an order id you stored.

A server should not trust the browser. It checks the order itself:

```js
import { verifyPayment } from 'https://paylink.melo-node.workers.dev/paylink-verify.js';
const v = await verifyPayment({ to, token: 'USDC', amount: '0.5', ref });
if (v.paid) ship(order); // true only for an exact match in a finalized block that the explorer confirms
```

`/shop` is a pretend shop that uses exactly this. The button's lookup by reference depends on the explorer, like the pay page's.

## Files

- `contracts/PayLink.sol`: the contract. `contracts/TestToken.sol`: tokens used only by tests.
- `src/core.mjs`: request, payment and receipt logic. `src/page.html`: the app. `src/footer.html`: its footer. `src/deploy.html`: one-click deployment page.
- `config/qms-testnet.json`: network settings. `contract` holds the deployed contract address; change it and rebuild to point the pages at another deployment.
- `src/embed.js`: the button script. `src/verify.js`: the server-side check. `src/shop.html`: the demo shop.
- `dist/`: the built files (`index.html`, `deploy.html`, `shop.html`, `paylink.js`, `paylink-verify.js`).

## Commands

```sh
npm install
npm run compile   # contracts -> build/
npm run build     # pages -> dist/
npm test          # 26 unit and contract tests (starts a local anvil chain)
npm run e2e       # 13 browser steps against a local chain, with a stand-in wallet
```

## Who it is for and what is next

PayLink is for testnet users, small sellers and dapp teams who want to add a pay button. So far every payment is our own test between our own wallets, and we are looking for outside testers.

Planned, not built yet: one-transaction token payments with permit, payments from smart accounts, and a paid hosted tier for businesses (webhooks on finalized payments, invoices, exports). Links and receipts stay free, and the contract takes no fee.

## Limits

- Signing a request is optional. An unsigned link proves nothing about who created it, and the pay page says so. A signed link shows that the receiving wallet set the address, amount, token, reference and note; a link whose contents no longer match its signature cannot be paid from the page. A signature does not tell the payer who owns that wallet.
- Signatures are checked through the RPC (signature recovery for plain wallets, ERC-1271 `isValidSignature` for smart accounts). A smart account signs by pasting: the create page shows the exact text, the account signs it with its own tool, and the signature (65 bytes up to a few kilobytes) is pasted back. This is tested against a minimal ERC-1271 account on a local chain and, on 28 December 2026, with a QuantumSafe smart account in ECDSA mode on QMS Testnet: its signature verified and the [payment to it](https://testnet.qmsscan.io/tx/0x7712802f84f81c0ea2a446d43354e205da7c39c4534fcc3b81b5e549908d0588) finalized. Both wallets in that test were our own. QuantumSafe's W-OTS+ mode and paying from a smart account are not tested.
- The note is marked as unverified, addresses are shown with their checksum, and mixed-case addresses with a wrong checksum are refused.
- The RPC and the explorer are both part of the QMS testnet infrastructure, so their agreement is a consistency check, not two independent witnesses.
- The reference in a link is not enforced on chain: a request can be paid more than once. When a request already has a matching payment, the pay page says so, links the receipt and hides the pay button behind "Pay again anyway".
- Finding earlier payments by reference depends on the explorer. If it is down, the pay page shows no warning; receipts still work from the RPC and say "RPC only".
- Wallet extensions do not connect to pages opened from disk, so the pages must be served from a web address.

## Hosting

The app runs as a Cloudflare Worker: static assets from `dist/` plus `src/worker.mjs`, which adds security headers (a strict Content-Security-Policy that allows connections only to the QMS RPC and explorer). If the pages were built without a contract address, the Worker fills it in from its `CONTRACT` variable. Any static host works too. Deployment page: `/deploy`.

## License

MIT
