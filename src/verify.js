// PayLink verification for servers (Node 18+, Deno, Bun, Workers): check that an order was paid and is final.
//   import { verifyPayment } from 'https://<paylink site>/paylink-verify.js';
//   const v = await verifyPayment({ to: '0x…', token: 'USDC', amount: '2.5', ref: order.ref });
//   if (v.paid) ship(order);
/*CORE*/
export const config = /*CONFIG*/;
// Give tx when you know the transaction; without it the payment is looked up by reference.
// paid is true only for a payment that matches every field, sits in a finalized block and that the explorer confirms too.
export async function verifyPayment({ to, token, amount, ref, tx }, opt) {
  const r = makeRequest(config, { to, symbol: token, amount: String(amount), ref });
  const list = tx ? [{ tx, ...await checkReceipt(config, r, tx, opt) }] : await findPayments(config, r, opt);
  const hit = list.find(p => p.status === 'final') || list[0] || null;
  return { paid: !!hit && hit.status === 'final', status: hit ? hit.status : 'not paid', payment: hit, request: r };
}
