import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import {
  bytesToHex as hex,
  hexToBytes,
  utf8ToBytes,
} from '@noble/hashes/utils';
import { bidId, insist, publicOffer, readBid, RESERVE } from './xmr-at';

export const signaturePattern = /^[1-9A-HJ-NP-Za-km-z]{86,88}$/;
export const receiptPattern = /^(?!0{64}$)[a-f0-9]{64}$/;

type Terms = { seller: string; qort: string; xmr: string; deadline: number };
export type Order = Terms & {
  signature: string;
  at: string;
  mode: number;
  confirmed: boolean;
  finished: boolean;
  balance: string;
  height: number;
  deployed: number;
  market: number;
  amount: string;
  creation: string;
  messages: { from: string; ticket?: string; receipt?: string }[];
};

export function validateOrder(s: Order, signature: string) {
  const offer = publicOffer(s.seller, s.qort, s.xmr, s.deadline, s.market);
  insist(
    (s.market === 2 || s.market === 3) &&
      s.signature === signature &&
      /^A[1-9A-HJ-NP-Za-km-z]{33}$/.test(s.at) &&
      Number.isSafeInteger(s.height) &&
      Number.isSafeInteger(s.deployed) &&
      s.deployed > 0 &&
      s.deployed <= s.height &&
      s.creation === hex(offer.program) &&
      s.amount === String(offer.amount + RESERVE) &&
      /^[0-9]{1,18}$/.test(s.balance) &&
      Number.isInteger(s.mode) &&
      s.mode >= 0 &&
      s.mode <= (s.market === 3 ? 7 : 5) &&
      s.finished === [2, 3, 5, 7].includes(s.mode) &&
      typeof s.confirmed === 'boolean' &&
      Array.isArray(s.messages)
  );
  return offer;
}

export function validBid(order: Order, ticket: string, buyer: string) {
  const t = readBid(ticket);
  insist(
    t.buyer === buyer &&
      t.id === bidId(order.signature, buyer) &&
      t.seller === order.seller &&
      t.qort === order.qort &&
      t.xmr === order.xmr
  );
  return t;
}

export function publicTerms(s: Terms) {
  return { seller: s.seller, qort: s.qort, xmr: s.xmr, deadline: s.deadline };
}

export type Job = Terms & {
  signature: string;
  at: string;
  settlement: boolean;
  role: 'buyer' | 'seller';
};
const jobKey = (account: string) => 'qortal-xmr-market-v2/' + account + '/';
export function jobSignatures(account: string) {
  const prefix = jobKey(account);
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(prefix.length))
    .filter((s) => signaturePattern.test(s));
}

// Persist only an authenticated, wallet-bound instruction and public progress.
// A Q-App cannot create a grant through an action parameter.
export function journal(account: string, root: string) {
  const prefix = jobKey(account);
  const mac = (body: string) =>
    hex(
      hmac(
        sha256,
        hexToBytes(root),
        utf8ToBytes(
          'tradebot-v2/selection-refund/optional-settlement-v1/' + prefix + body
        )
      )
    );
  function load(signature: string): Job {
    const { body, tag } = JSON.parse(
      localStorage.getItem(prefix + signature) || '{}'
    );
    insist(typeof body === 'string' && mac(body) === tag);
    const job = JSON.parse(body);
    insist(
      job.signature === signature &&
        job.role === (job.seller === account ? 'seller' : 'buyer')
    );
    return job;
  }
  function save(job: Job) {
    const body = JSON.stringify(job);
    insist(signaturePattern.test(job.signature));
    const key = prefix + job.signature;
    if (!localStorage.getItem(key))
      localStorage.setItem(key, JSON.stringify({ body, tag: mac(body) }));
    insist(JSON.stringify(load(job.signature)) === body);
  }
  function mark(signature: string, stage: string) {
    localStorage.setItem(prefix + signature + '/status', stage);
  }
  function status(signature: string) {
    return localStorage.getItem(prefix + signature + '/status') || 'Submitted';
  }
  return { load, save, mark, status };
}

type Progress = {
  phase: number;
  confirmed: boolean;
  left: number;
  seller: boolean;
  funded: boolean;
  sentReceipt: boolean;
  hasReceipt: boolean;
  authorized: boolean;
};
export function nextAction(p: Progress) {
  if (!p.confirmed) return 'Confirming';
  switch (p.phase) {
    case 4:
      return p.seller && p.left > 150 ? 'Match' : 'Waiting for selection';
    case 0:
      if (p.seller) {
        if (p.left <= 0) return 'Refund';
        if (p.hasReceipt && p.left > 60) return 'Authorize';
        return p.authorized ? 'Authorization pending' : 'Waiting for deposit';
      }
      if (p.funded)
        return p.sentReceipt ? 'Waiting for authorization' : 'Notify';
      return p.left > 120 ? 'Funding approval required' : 'Waiting for refund';
    case 1:
      return p.seller
        ? p.left <= 0
          ? 'Refund'
          : 'Waiting for claim'
        : p.left > 20 && p.funded
          ? 'Claim'
          : 'Waiting for refund';
    case 2:
      return p.seller ? 'Sweep' : 'Paid';
    case 3:
      return !p.seller && p.funded ? 'Sweep' : 'Refunded';
    case 5:
      return 'Cancelled';
    default:
      return 'Hold';
  }
}
