import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex as hex } from '@noble/hashes/utils';
import { base58 } from '@scure/base';
import publicKeyToAddress from '../utils/generateWallet/publicKeyToAddress';
import { testnetTrade, genesis, progressXmrOrders } from './testnet-pilot';
import {
  match,
  readBid,
  creation,
  deploymentAddress,
  publicOffer,
} from './xmr-at';
import { sameCoreNetwork } from '../../electron/src/trading-network';
const policy = vi.hoisted(() => ({ allowNewXmrFunding: true, locked: false }));
vi.mock('../atoms/presence', () => ({ isHubLocked: () => policy.locked }));
vi.mock('./xmr-policy', () => ({
  allowNewXmrFunding: () => policy.allowNewXmrFunding,
}));
vi.mock('asmcrypto.js/asmcrypto.all.js', async (original) => original());
vi.mock('../../electron/src/trading-network', async (original) => ({
  ...(await original<object>()),
  isTradingLocal: (url: string) => url === 'https://127.0.0.1:63391',
}));
vi.mock('../background/background', () => ({
  getBaseApi: async () => base,
  getSaveWallet: async () => ({ address0: user.account }),
  getKeyPair: async () => user,
}));
vi.mock('../utils/chromeStorage', () => ({
  getSigningContextRevision: () => revision,
}));
vi.mock('./monero-wallet', () => ({
  getMoneroWalletContext: async () => ({
    qortalAddress: user.account,
    privateSpendKey: user.root,
    publicWallet: { address: 'x', network: 'stagenet' },
  }),
}));
vi.mock('./monero-operations', () => ({
  readMoneroWallet: async () => ({
    address: 'x',
    synced: true,
    daemonHeight: 10000,
    unlockedBalanceAtomic: '100000000000',
  }),
  sendMoneroPayment: async (args, check, ask, save) => {
    await check();
    await save(receipt);
    return receipt;
  },
}));
function person(n: number) {
  const seed = new Uint8Array(32).fill(n),
    pub = ed25519.getPublicKey(seed);
  return {
    account: String(publicKeyToAddress(pub)),
    root: hex(sha256(pub)),
    privateKey: base58.encode(seed),
    publicKey: base58.encode(pub),
  };
}
const buyer = person(1),
  seller = person(2);
const receipt = 'a'.repeat(64),
  reference = base58.encode(new Uint8Array(64).fill(4));
let info,
  user,
  revision,
  base,
  posted,
  lock,
  ticket,
  signature,
  depth,
  balance,
  fail;
const yes = async () => ({ accepted: true });
const run = async (leg: string, options = {}, ask = yes): Promise<any> =>
  testnetTrade({ leg, signature, ticket, receipt, ...options }, ask);
const request = () =>
  run('request', {
    qort: '0.1',
    xmr: '0.020000000001',
    seller: seller.account,
  });
async function launch() {
  ticket = (await request()).request;
  user = seller;
  signature = (await run('deploy')).signature;
  user = buyer;
}
beforeEach(() => {
  localStorage.clear();
  policy.locked = false;
  policy.allowNewXmrFunding = true;
  info = {
    isTestNet: true,
    moneroNetwork: 'stagenet',
    testnetGenesisSignature: genesis,
  };
  revision = 1;
  user = buyer;
  base = 'https://127.0.0.1:63391';
  posted = [];
  depth = 10;
  balance = '1.0';
  fail = false;
  window.moneroWallet = {
    joint: async (_, data) => ({
      result: {
        txId: receipt,
        depth,
        ...((data as any).spend ? { sweep: 'b'.repeat(64) } : {}),
      },
    }),
  } as any;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options) => {
      expect(options.redirect).toBe('error');
      if (url.endsWith('/admin/info')) return Response.json(info);
      if (url.endsWith('/admin/status'))
        return Response.json({
          height: 42,
          numberOfConnections: 2,
          isSynchronizing: false,
        });
      if (url.endsWith('/blocks/last'))
        return Response.json({ height: 42, timestamp: Date.now() });
      if (url.endsWith('/blocks/byheight/1'))
        return Response.json({ signature: genesis });
      if (url.includes('/transactions/unitfee')) return Response.json(1000000);
      if (url.includes('/addresses/balance/')) return new Response(balance);
      if (url.includes('/addresses/lastreference/'))
        return new Response(reference);
      if (url.includes('/at/xmr/orders?'))
        return Response.json({ market: 3, orders: [] });
      if (url.includes('/at/xmr/')) return Response.json(lock);
      expect(url).toBe(
        'http://127.0.0.1:63391/transactions/process?apiVersion=2'
      );
      const bytes = base58.decode(options.body);
      expect(
        ed25519.verify(
          bytes.slice(-64),
          bytes.slice(0, -64),
          base58.decode(user.publicKey)
        )
      ).toBe(true);
      posted.push(bytes);
      if (fail) throw Error('timeout');
      if (bytes[3] === 16) {
        const v = new DataView(bytes.buffer, bytes.byteOffset);
        const pos = 112 + 4 + v.getUint32(112);
        const description = new TextDecoder().decode(
          bytes.slice(pos + 4, pos + 4 + v.getUint32(pos))
        );
        lock = {
          at: base58.encode(new Uint8Array([23, ...new Uint8Array(24)])),
          seller: seller.account,
          description,
          confirmed: true,
          mode: 0,
          finished: false,
          txid: '0'.repeat(64),
          deployed: 43,
          height: 46,
          paid: '0',
          amount: '20000000',
          balance: '19999999',
          creation: hex(bytes.slice(-918, -88)),
        };
      } else expect(bytes[3]).toBe(17);
      return Response.json({ signature: base58.encode(bytes.slice(-64)) });
    })
  );
});
afterEach(() => {
  localStorage.clear();
  delete window.moneroWallet;
  vi.unstubAllGlobals();
});
it('checks genesis on a signed-in switch', async () => {
  expect(await sameCoreNetwork(base, 'https://another.example')).toBe(true);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ isTestNet: false }));
  expect(await sameCoreNetwork(base, 'https://another.example')).toBe(false);
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ ...info, testnetGenesisSignature: 'other' })
  );
  expect(await sameCoreNetwork(base, 'https://another.example')).toBe(false);
});
it('pins the full Java bytecode and data words', () => {
  const program = creation(
    'QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWG',
    'QaocGjTZsQshXQswb4K2kX3wTARtBUmg2F',
    new Uint8Array(32),
    new Uint8Array([2, ...new Uint8Array(31)]),
    new Uint8Array(32),
    10000001n,
    10000000001n,
    1900
  );
  expect(hex(sha256(program))).toBe(
    '68ca5738d4af919f9441f9be3dd3ca5738f7f8bab5539e646f08dacffce39650'
  );
});
it('locks QORT in a real deploy transaction and exchanges only the correct shares', async () => {
  await launch();
  const a = match(lock.description, buyer.account, buyer.root),
    b = match(lock.description, seller.account, seller.root);
  expect(a.address).toBe(b.address);
  expect(a.address.startsWith('5')).toBe(true);
  expect(a.unlock(hex(b.seed))).toBe(b.unlock(hex(a.seed)));
  expect(() => a.unlock(hex(a.seed))).toThrow();
  expect((await run('fund')).receipt).toBe(receipt);
  await expect(run('fund')).rejects.toThrow();
  user = seller;
  await expect(run('deploy')).rejects.toThrow();
  await run('authorize');
  expect(hex(posted.at(-1).slice(-106, -74))).toBe(receipt);
  await expect(run('refund')).rejects.toThrow();
  user = buyer;
  lock.mode = 1;
  lock.txid = receipt;
  await run('claim');
  expect(hex(posted.at(-1).slice(-106, -74))).toBe(hex(a.seed));
  user = seller;
  Object.assign(lock, { mode: 2, witness: hex(a.seed), finished: true });
  await expect(run('sweep')).rejects.toThrow();
  lock.paid = '10000000';
  expect((await run('sweep')).sweep).toHaveLength(64);
});
it('cannot authorize after an uncertain cancellation and retries identical bytes', async () => {
  await launch();
  await run('fund');
  user = seller;
  fail = true;
  await expect(run('refund')).rejects.toThrow();
  fail = false;
  await expect(run('authorize')).rejects.toThrow();
  await run('refund');
  expect(posted[1]).toEqual(posted[2]);
  const witness = hex(posted[2].slice(-106, -74));
  Object.assign(lock, { mode: 3, witness, finished: true });
  user = buyer;
  expect((await run('sweep')).sweep).toHaveLength(64);
});
it.each([
  { confirmed: false },
  { creation: '00' },
  { height: 250 },
  { balance: '2' },
  { finished: true },
  { amount: '10000000' },
])('rejects altered or immature lock %o', async (change) => {
  await launch();
  Object.assign(lock, change);
  await expect(run('fund')).rejects.toThrow();
});
it('rejects depth loss, malformed terms and wrong wallet', async () => {
  await launch();
  user = seller;
  depth = 9;
  await expect(run('authorize')).rejects.toThrow();
  expect(() => readBid(ticket.replace('0.1', '0.2'))).toThrow();
  expect(() =>
    readBid(ticket.replace('0.020000000001', '0.000000000001'))
  ).toThrow();
  await expect(run('fund')).rejects.toThrow();
});
it.each(['network', 'genesis', 'account', 'remote', 'refused', 'insufficient'])(
  'rechecks %s before signing',
  async (reason) => {
    ticket = (await request()).request;
    user = seller;
    let calls = 0;
    if (reason === 'insufficient') balance = '0.22';
    await expect(
      run('deploy', {}, async () => {
        if (++calls === 1) return { accepted: true };
        if (reason === 'network') info.isTestNet = false;
        if (reason === 'genesis') info.testnetGenesisSignature = 'wrong';
        if (reason === 'account') revision++;
        if (reason === 'remote') base = 'https://test.example';
        return { accepted: reason !== 'refused' };
      })
    ).rejects.toThrow();
    expect(posted).toHaveLength(0);
  }
);

const sentData = () => posted[posted.length - 1].slice(154, -74);
async function sell() {
  user = seller;
  signature = (await run('sellV3', { qort: '0.1', xmr: '0.05' })).signature;
  const offer = publicOffer(seller.account, '0.1', '0.05', 522);
  expect(hex(posted[0].slice(-offer.program.length - 88, -88))).toBe(
    hex(offer.program)
  );
  lock = {
    ...lock,
    at: deploymentAddress(base58.encode(posted[0])),
    market: 3,
    creation: hex(offer.program),
    qort: '0.1',
    xmr: '0.05',
    mode: 4,
    signature,
    deadline: 522,
    messages: [],
    binding: '0'.repeat(256),
  };
}
async function selectBuyer() {
  await sell();
  user = buyer;
  await run('buyV3');
  const ticket = new TextDecoder().decode(sentData());
  expect(readBid(ticket).buyer).toBe(buyer.account);
  lock.messages = [{ from: buyer.account, ticket }];
  user = seller;
  await progressXmrOrders();
  const data = sentData();
  expect(data).toHaveLength(1328);
  lock.mode = 0;
  lock.description = new TextDecoder()
    .decode(data.slice(128))
    .replace(/\0+$/, '');
  lock.binding = hex(data.slice(0, 128));
  lock.messages = [];
}
it('cannot grant unattended actions via Q-App payload, or fund under the release policy', async () => {
  policy.allowNewXmrFunding = false;
  await expect(run('tick', { automated: true })).rejects.toThrow();
  await expect(run('fund')).rejects.toThrow();
  await expect(
    run('sellV3', { qort: '0.1', xmr: '0.05' }, async () => ({
      accepted: false,
    }))
  ).rejects.toThrow();
  expect(posted).toHaveLength(0);
});
it('does not reveal the seller share on activation without a settlement grant', async () => {
  policy.allowNewXmrFunding = false;
  await selectBuyer();
  lock.height = lock.deadline;
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
  expect((await run('jobs')).jobs[0].stage).toContain('Hold');
});
it('selects a confirmed public bid and automatically refunds exactly once at expiry with permission', async () => {
  await selectBuyer();
  expect(posted).toHaveLength(3);
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
  lock.height = 522;
  lock.confirmed = false;
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
  lock.confirmed = true;
  policy.locked = true;
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
  policy.locked = false;
  await progressXmrOrders();
  expect(posted).toHaveLength(4);
  const refund = sentData();
  expect(hex(refund)).toBe(
    hex(match(lock.description, seller.account, seller.root).seed)
  );
  await progressXmrOrders();
  expect(hex(posted[4])).toBe(hex(posted[3]));
  lock.mode = 3;
  lock.finished = true;
  lock.witness = hex(refund);
  await progressXmrOrders();
  expect((await run('jobs')).jobs[0].stage).toBe('Refunded');
  expect(posted).toHaveLength(5);
});
it('holds a tampered grant and never releases an unmatched share', async () => {
  await sell();
  const key = Object.keys(localStorage).find((s) =>
    s.endsWith('/' + signature)
  );
  localStorage.setItem(key, localStorage.getItem(key).replace('0.05', '0.1'));
  await progressXmrOrders();
  expect(posted).toHaveLength(1);
  expect(localStorage.getItem(key + '/status')).toContain('Hold');
});
it('refuses to fund when the selected state commitment changed', async () => {
  await selectBuyer();
  user = buyer;
  lock.binding = '0'.repeat(256);
  await expect(run('fund')).rejects.toThrow();
  expect(posted).toHaveLength(3);
});
it('drives notice, authorization, claim and sweep only with scoped settlement approval', async () => {
  await selectBuyer();
  user = buyer;
  await run('fund');
  await progressXmrOrders();
  expect(hex(sentData())).toBe('02' + receipt);
  lock.messages = [{ from: buyer.account, receipt }];
  user = seller;
  depth = 9;
  await progressXmrOrders();
  expect(posted).toHaveLength(4);
  depth = 10;
  await progressXmrOrders();
  expect(hex(sentData())).toBe(receipt);
  lock.mode = 1;
  lock.txid = receipt;
  user = buyer;
  await progressXmrOrders();
  const witness = hex(sentData());
  expect(witness).toBe(
    hex(match(lock.description, buyer.account, buyer.root).seed)
  );
  lock.witness = witness;
  lock.finished = true;
  lock.paid = '10000000';
  lock.mode = 2;
  user = seller;
  await progressXmrOrders();
  expect((await run('jobs')).jobs[0].stage).toBe('Sweep pending');
});
it('rejects a different AT on the same order even if the deadline has passed', async () => {
  await selectBuyer();
  lock.at = 'A'.repeat(34);
  lock.height = 530;
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
});
it('does not expand existing grants after a funding policy change', async () => {
  policy.allowNewXmrFunding = false;
  await selectBuyer();
  user = buyer;
  policy.allowNewXmrFunding = true;
  await expect(run('fund')).rejects.toThrow();
  user = seller;
  lock.messages = [{ from: buyer.account, receipt }];
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
});
it('returns a funded buyer deposit when the AT refunds before authorization', async () => {
  await selectBuyer();
  user = buyer;
  await run('fund');
  user = seller;
  lock.height = lock.deadline;
  await progressXmrOrders();
  lock.witness = hex(sentData());
  lock.mode = 3;
  lock.finished = true;
  user = buyer;
  await progressXmrOrders();
  expect((await run('jobs')).jobs[0].stage).toBe('Sweep pending');
});
it('retries an uncertain bid using identical signed bytes', async () => {
  await sell();
  user = buyer;
  fail = true;
  await expect(run('buyV3')).rejects.toThrow();
  fail = false;
  await run('buyV3');
  expect(hex(posted[2])).toBe(hex(posted[1]));
});
it('retries the exact notice until chain evidence confirms delivery', async () => {
  await selectBuyer();
  user = buyer;
  await run('fund');
  fail = true;
  await progressXmrOrders();
  fail = false;
  await progressXmrOrders();
  expect(posted).toHaveLength(5);
  expect(hex(posted[4])).toBe(hex(posted[3]));
  lock.messages = [{ from: buyer.account, receipt }];
  await progressXmrOrders();
  expect(posted).toHaveLength(5);
});
it('holds a selected order with no settlement grant even on a manual authorization request', async () => {
  policy.allowNewXmrFunding = false;
  await selectBuyer();
  await expect(run('authorize')).rejects.toThrow();
  expect(posted).toHaveLength(3);
});

it('observes an unactivated reservation through offline expiry without signing', async () => {
  await selectBuyer();
  lock.mode = 6;
  lock.witness = '0'.repeat(64);
  lock.height = lock.deadline;
  for (const account of [seller, buyer]) {
    user = account;
    await progressXmrOrders();
    expect((await run('jobs')).jobs[0].stage).toBe('Reserved · funding paused');
    for (const leg of ['fund', 'claim', 'authorize', 'refund', 'sweep', 'arm'])
      await expect(run(leg)).rejects.toThrow();
  }
  lock.finished = true;
  lock.mode = 7;
  for (const account of [seller, buyer]) {
    user = account;
    await progressXmrOrders();
    expect((await run('jobs')).jobs[0].stage).toBe('Reservation expired');
  }
  expect(posted).toHaveLength(3);
});

it('rejects a reservation contract presented as a legacy order', async () => {
  await sell();
  lock.market = 2;
  user = buyer;
  await expect(run('buyV3')).rejects.toThrow();
  expect(posted).toHaveLength(1);
});

it('refuses old Hub sell requests and a Core without a reservation index', async () => {
  await expect(run('sell', { qort: '0.1', xmr: '0.05' })).rejects.toThrow();
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((input, init) =>
    String(input).includes('/at/xmr/orders?')
      ? Promise.resolve(Response.json({ orders: [] }))
      : original(input, init)
  );
  await expect(sell()).rejects.toThrow();
  expect(posted).toHaveLength(0);
});

it('relays only a previously observed, validated seller witness after a rollback and expiry', async () => {
  await selectBuyer();
  user = buyer;
  await run('fund');
  const witness = hex(
    match(lock.description, seller.account, seller.root).seed
  );
  lock.mode = 3;
  lock.finished = true;
  lock.confirmed = false;
  lock.witness = 'ab'.repeat(32);
  await progressXmrOrders();
  expect((await run('jobs')).jobs[0].stage).toContain('Hold');
  lock.witness = witness;
  await progressXmrOrders();
  expect((await run('jobs')).jobs[0].stage).toBe('Confirming refund');
  lock.mode = 0;
  lock.finished = false;
  lock.confirmed = true;
  lock.witness = '0'.repeat(64);
  lock.height = lock.deadline + 1;
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
  lock.height++;
  await progressXmrOrders();
  expect(hex(sentData())).toBe(witness);
  await progressXmrOrders();
  expect(hex(posted[4])).toBe(hex(posted[3]));
});

it('remembers an orphaned refund observed only by manual inspection and refuses a conflicting claim', async () => {
  await selectBuyer();
  user = buyer;
  await run('fund');
  lock.mode = 3;
  lock.finished = true;
  lock.confirmed = false;
  lock.witness = hex(match(lock.description, seller.account, seller.root).seed);
  await run('inspect');
  lock.mode = 1;
  lock.finished = false;
  lock.confirmed = true;
  lock.txid = receipt;
  lock.witness = '0'.repeat(64);
  await expect(run('claim')).rejects.toThrow();
  await progressXmrOrders();
  expect(posted).toHaveLength(3);
});

it('rejects activation at the funding cutoff even with settlement permission', async () => {
  await selectBuyer();
  user = buyer;
  lock.height = lock.deadline - 120;
  await expect(run('fund')).rejects.toThrow();
  expect(posted).toHaveLength(3);
});
