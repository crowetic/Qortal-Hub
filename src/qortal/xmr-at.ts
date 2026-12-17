// Canonical public terms and CIYAM v2 creation bytes for MoneroTestnetAt.
// Only the trusted Hub renderer derives the per-trade secrets below.
import { ed25519, x25519 } from '@noble/curves/ed25519';
import { bytesToNumberLE, numberToBytesLE } from '@noble/curves/abstract/utils';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { keccak_256 } from '@noble/hashes/sha3';
import {
  bytesToHex as hex,
  hexToBytes as bytes,
  concatBytes as cat,
  utf8ToBytes as text,
} from '@noble/hashes/utils';
import { base58xmr, base58 } from '@scure/base';
import publicKeyToAddress from '../utils/generateWallet/publicKeyToAddress';
import { isValidQortalAddress } from '../encryption/addressKeyCheck';
import { moneroAtomicAmount } from '../lib/monero/amount';
import { parseDecimalAmount } from '../transactions/paymentSafety';
export const RESERVE = 10000000n;
export function insist(ok: unknown): asserts ok {
  if (!ok)
    throw Error(
      'Trade evidence or network does not match. Refresh and verify the trade.'
    );
}
const point = ed25519.ExtendedPoint;
const order = ed25519.CURVE.n;
const le = (n: bigint) => hex(numberToBytesLE(n, 32));
const domain = 'qortal/xmr/stagenet/matched/v1/';
const field = (s: string, n = 32) => {
  insist(typeof s === 'string' && s.length === n * 2 && /^[0-9a-f]+$/.test(s));
  return bytes(s);
};
const sign = (s: string, k: Uint8Array) =>
  hex(ed25519.sign(text(domain + s), k));
const verify = (s: string, signature: string, pub: string) =>
  insist(
    ed25519.verify(field(signature, 64), text(domain + s), field(pub), {
      zip215: false,
    })
  );
function share(root: string, id: string) {
  const derive = (key: string) =>
    hmac(sha256, field(root), text(domain + key + '/' + id));
  const seed = derive('spend'),
    view = derive('view');
  const parts = [
    hex(ed25519.getPublicKey(seed)),
    hex(sha256(seed)),
    hex(x25519.getPublicKey(view)),
  ];
  return { seed, view, parts };
}
export function bid(
  qort: string,
  xmr: string,
  seller: string,
  key: string,
  root: string,
  nonce: string
) {
  field(nonce, 16);
  const prefix = ['qx1', nonce, hex(base58.decode(seller)), qort, xmr];
  const seed = base58.decode(key).slice(0, 32);
  const local = share(root, prefix.join('|'));
  const body = [
    ...prefix,
    hex(ed25519.getPublicKey(seed)),
    ...local.parts,
  ].join('|');
  const result = [body, sign(body, seed), sign(body, local.seed)].join('|');
  readBid(result);
  return result;
}
export function readBid(request: string) {
  insist(typeof request === 'string' && request.length <= 700);
  const fields = request.split('|');
  const [
    version,
    id,
    sellerHex,
    qort,
    xmr,
    buyerPub,
    spend,
    claim,
    view,
    sig,
    proof,
  ] = fields;
  const body = fields.slice(0, 9).join('|');
  const seller = base58.encode(field(sellerHex, 25));
  const buyer = String(publicKeyToAddress(field(buyerPub)));
  insist(
    fields.length === 11 &&
      version === 'qx1' &&
      isValidQortalAddress(seller) &&
      buyer !== seller &&
      seller.startsWith('Q')
  );
  field(id, 16);
  field(claim);
  field(view);
  insist(/^(0|1)(\.\d{1,8})?$/.test(qort) && /^(0|1)(\.\d{1,12})?$/.test(xmr));
  const amount = parseDecimalAmount(qort).atomic;
  const atomic = moneroAtomicAmount(xmr);
  insist(
    amount > 0n &&
      amount <= 100000000n &&
      BigInt(atomic) > 10000000000n &&
      BigInt(atomic) <= 1000000000000n
  );
  verify(body, sig, buyerPub);
  verify(body, proof, spend);
  return {
    buyer,
    seller,
    qort,
    xmr,
    amount,
    atomic,
    id,
    claim,
    spend,
    view,
    context: fields.slice(0, 5).join('|'),
  };
}

export function agreement(
  request: string,
  root: string,
  restore: number,
  deadline: number
) {
  readBid(request);
  const local = share(root, request);
  const message = [request, restore, deadline, ...local.parts].join('|');
  return message + '|' + sign(message, local.seed);
}
export function match(description: string, account: string, root: string) {
  insist(typeof description === 'string' && description.length < 1200);
  const fields = description.split('|');
  insist(fields.length === 17);
  const request = fields.slice(0, 11).join('|');
  const terms = readBid(request);
  const [start, end, spend, refund, view, proof] = fields.slice(11);
  verify(fields.slice(0, 16).join('|'), proof, spend);
  insist(/^[1-9]\d{0,8}$/.test(start) && /^[1-9]\d{0,8}$/.test(end));
  const restore = Number(start),
    deadline = Number(end);
  const seller = account === terms.seller;
  insist(seller || account === terms.buyer);
  const local = share(root, seller ? request : terms.context);
  insist(
    local.parts.join('|') ===
      (seller ? fields.slice(13, 16) : fields.slice(6, 9)).join('|')
  );
  const other = seller ? terms.spend : spend;
  const peer = point.fromHex(field(other));
  insist(
    peer.isTorsionFree() &&
      !peer.equals(point.ZERO) &&
      peer.toHex() === other &&
      spend !== terms.spend &&
      refund !== terms.claim
  );
  const joint = peer.add(point.fromHex(local.parts[0]));
  insist(!joint.equals(point.ZERO));
  const shared = x25519.getSharedSecret(
    local.view,
    field(seller ? terms.view : view)
  );
  const scalar =
    bytesToNumberLE(hmac(sha256, shared, text(domain + description))) % order;
  const payload = cat(
    Uint8Array.of(24),
    joint.toRawBytes(),
    point.BASE.multiply(scalar).toRawBytes()
  );
  const address = base58xmr.encode(
    cat(payload, keccak_256(payload).slice(0, 4))
  );
  const program = creation(
    terms.seller,
    terms.buyer,
    field(terms.claim),
    field(refund),
    sha256(text(address)),
    terms.amount,
    BigInt(terms.atomic),
    deadline
  );
  const unlock = (witness: string) => {
    const seed = field(witness);
    insist(
      hex(sha256(seed)) === (seller ? terms.claim : refund) &&
        hex(ed25519.getPublicKey(seed)) === other
    );
    const sum =
      (ed25519.utils.getExtendedPublicKey(seed).scalar +
        ed25519.utils.getExtendedPublicKey(local.seed).scalar) %
      order;
    insist(point.BASE.multiply(sum).equals(joint));
    return le(sum);
  };
  return {
    terms,
    seller,
    program,
    address,
    restore,
    deadline,
    unlock,
    seed: local.seed,
    privateViewKey: le(scalar),
  };
}
export const uint = (n: bigint, width = 8) =>
  numberToBytesLE(n, width).reverse();
const sized = (b: Uint8Array) => cat(uint(BigInt(b.length), 4), b);
// This fixed code and pointer table are pinned by the Java and Hub fixtures.
const code = bytes(
  '0002000001ba002e0000000000000000000000003503010000002b303303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d00000017dd3505010000002d240000002d00000018cc32030a330109000000193203093301090000001a3503000000002c200000002c0000001661240000001e0000000052240000001f00000001482400000020000000023e2400000021000000033433011d0000001c3702050000002d0000001a000000181b0000002d14010000002a0000000000000003281a000000081b0000002a0b1a00000155240000001e00000000f0240000001f00000001e6240000002000000002dc240000002100000003d233011d0000001c3702050000002d0000001a000000181b0000002d14010000002a000000000000000328020000002600000022020000002700000023020000002800000024020000002900000025010000002a00000000000000011a00000008240000001e0000000460240000001f00000005562400000020000000064c2400000021000000074233011d0000001b3702050000002d0000001a000000181b0000002d2233011d0000001d33040200000014010000002a0000000000000002281a00000008'
);
const table = bytes(
  '00000000000000010000000000000020000000000000001e00000000000000220000000000000008000000000000000c00000000000000040000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
);
export function creation(
  seller: string,
  buyer: string,
  claim: Uint8Array,
  refund: Uint8Array,
  joint: Uint8Array,
  qort: bigint,
  xmr: bigint,
  deadline: number
) {
  const padded = (s: string) => cat(base58.decode(s), new Uint8Array(7));
  return cat(
    code,
    padded(seller),
    padded(buyer),
    claim,
    refund,
    joint,
    uint(qort),
    uint(xmr),
    uint(BigInt(deadline - 1) << 32n),
    table
  );
}
export function deploy(
  description: string,
  program: Uint8Array,
  amount: bigint
) {
  return cat(
    sized(text('qortal-xmr-v1')),
    sized(text(description)),
    sized(text('trade')),
    sized(text('xmr')),
    sized(program),
    uint(amount + RESERVE),
    uint(0n)
  );
}
export function message(at: string, data: Uint8Array) {
  insist(data.length === 32);
  return messageBytes(at, data);
}
function messageBytes(at: string, data: Uint8Array) {
  insist(at.startsWith('A') && base58.decode(at).length === 25);
  return cat(
    uint(0n, 4),
    Uint8Array.of(1),
    base58.decode(at),
    uint(0n),
    sized(data),
    Uint8Array.of(0, 0)
  );
}
export function signed(
  type: 16 | 17,
  body: Uint8Array,
  key: string,
  reference: string,
  timestamp: number,
  unit: bigint
) {
  const seed = base58.decode(key).slice(0, 32);
  const ref = base58.decode(reference);
  insist(
    seed.length === 32 && ref.length === 64 && unit > 0n && unit <= 1000000n
  );
  const unsigned = cat(
    uint(BigInt(type), 4),
    uint(BigInt(timestamp)),
    uint(0n, 4),
    ref,
    ed25519.getPublicKey(seed),
    body
  );
  const fee = unit * BigInt(Math.ceil((unsigned.length + 72) / 1024));
  const data = cat(unsigned, uint(fee));
  const sig = ed25519.sign(data, seed);
  return {
    fee,
    signature: base58.encode(sig),
    raw: base58.encode(cat(data, sig)),
  };
}

// Version 2 is seller-first. Program bytes are generated by MoneroTestnetAt.offer.
// The last 46 words are the same data layout as the matched program.
const offerCode = bytes(
  '000200000318002e0000000000000000000000003503010000002b303503000000002c200000002c0000001618010000002a0000000000000005283303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d000000176932030a33010900000019240000001e0000000055240000001f000000014b24000000200000000241240000002100000003373505010000002d240000002d000000170f1a00000019010000002c0000000000000530230000002d0000002c0f1a00000008010000002d00000000000000003305020000002d010000002c00000000000000043301090000002c010000002d00000000000000203305020000002d010000002c00000000000000083301090000002c010000002d00000000000000403305020000002d010000002c000000000000000c3301090000002c010000002d00000000000000603305020000002d010000002c00000000000000103301090000002c010000002a0000000000000000303303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d00000017dd3505010000002d240000002d00000018cc32030a330109000000193203093301090000001a3503000000002c200000002c0000001661240000001e0000000052240000001f00000001482400000020000000023e2400000021000000033433011d0000001c3702050000002d0000001a000000181b0000002d14010000002a0000000000000003281a000001661b0000002a0b1a000002b3240000001e00000000f0240000001f00000001e6240000002000000002dc240000002100000003d233011d0000001c3702050000002d0000001a000000181b0000002d14010000002a000000000000000328020000002600000022020000002700000023020000002800000024020000002900000025010000002a00000000000000011a00000166240000001e0000000460240000001f00000005562400000020000000064c2400000021000000074233011d0000001b3702050000002d0000001a000000181b0000002d2233011d0000001d33040200000014010000002a0000000000000002281a00000166'
);
// Version 3 reserves a match without putting a spend share at risk.
const reservationCode = bytes(
  '0002000003da002e0000000000000000000000003503010000002b303503000000002c200000002c0000001618010000002a0000000000000005283303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d000000176932030a33010900000019240000001e0000000055240000001f000000014b24000000200000000241240000002100000003373505010000002d240000002d000000170f1a00000019010000002c0000000000000530230000002d0000002c0f1a00000008010000002d00000000000000003305020000002d010000002c00000000000000043301090000002c010000002d00000000000000203305020000002d010000002c00000000000000083301090000002c010000002d00000000000000403305020000002d010000002c000000000000000c3301090000002c010000002d00000000000000603305020000002d010000002c00000000000000103301090000002c010000002a0000000000000006303503000000002c200000002c0000001618010000002a0000000000000007283303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d00000017be3505010000002d010000002c0000000000000021240000002d0000002ca032030a33010900000019240000001e0000000063240000001f00000001592400000020000000024f24000000210000000345330502000000173301090000001a2400000022000000102d24000000230000001123240000002400000012192400000025000000130f1a000002421a00000166010000002a0000000000000000303303040000002b3501250000002d1b0000002d07293503070000002b3503050000002d240000002d00000017dd3505010000002d240000002d00000018cc32030a330109000000193203093301090000001a3503000000002c200000002c000000163933011d0000001c3702050000002d0000001a000000181b0000002d14010000002a0000000000000003281a000002501b0000002a0b1a00000375240000001e00000000f0240000001f00000001e6240000002000000002dc240000002100000003d233011d0000001c3702050000002d0000001a000000181b0000002d14010000002a000000000000000328020000002600000022020000002700000023020000002800000024020000002900000025010000002a00000000000000011a00000250240000001e0000000460240000001f00000005562400000020000000064c2400000021000000074233011d0000001b3702050000002d0000001a000000181b0000002d2233011d0000001d33040200000014010000002a0000000000000002281a00000250'
);
export function publicOffer(
  seller: string,
  qort: string,
  xmr: string,
  deadline: number,
  market = 3
) {
  insist(
    (market === 2 || market === 3) &&
      typeof seller === 'string' &&
      isValidQortalAddress(seller) &&
      seller.startsWith('Q') &&
      typeof qort === 'string' &&
      typeof xmr === 'string' &&
      /^(0|1)(\.\d{0,7}[1-9])?$/.test(qort) &&
      /^(0|1)(\.\d{0,11}[1-9])?$/.test(xmr) &&
      Number.isSafeInteger(deadline) &&
      deadline >= 4 &&
      deadline <= 999999999
  );
  const amount = parseDecimalAmount(qort).atomic;
  const atomic = BigInt(moneroAtomicAmount(xmr));
  insist(
    amount > 0n &&
      amount <= 100000000n &&
      atomic > 10000000000n &&
      atomic <= 1000000000000n
  );
  const words = cat(
    base58.decode(seller),
    new Uint8Array(135),
    uint(amount),
    uint(atomic),
    uint(BigInt(deadline - 1) << 32n),
    table
  );
  words.set(uint(4n), 42 * 8);
  return {
    amount,
    program: cat(market === 3 ? reservationCode : offerCode, words),
  };
}

export function bidId(signature: string, buyer: string) {
  return hex(
    sha256(text('qortal/xmr/order/v2/' + signature + '/' + buyer)).slice(0, 16)
  );
}

export function selection(description: string, program: Uint8Array) {
  const payload = text(description);
  insist(payload.length < 1200 && program.length === 830);
  return cat(
    program.slice(-336, -208),
    payload,
    new Uint8Array(1200 - payload.length)
  );
}

export function marketMessage(at: string, data: Uint8Array) {
  insist(
    [1, 33, 1328].includes(data.length) ||
      (data.length >= 550 && data.length <= 700)
  );
  return messageBytes(at, data);
}

// Core DeployAtTransaction derives the AT address from bytes for signing.
export function deploymentAddress(raw: string) {
  const digest = ripemd160(sha256(base58.decode(raw).slice(0, -64)));
  const body = cat(Uint8Array.of(23), digest);
  return base58.encode(cat(body, sha256(sha256(body)).slice(0, 4)));
}
