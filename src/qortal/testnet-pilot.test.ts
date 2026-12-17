import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex as hex } from '@noble/hashes/utils';
import { base58 } from '@scure/base';
import publicKeyToAddress from '../utils/generateWallet/publicKeyToAddress';
import { testnetTrade, genesis } from './testnet-pilot';
import { match, readBid, creation } from './xmr-at';
import { sameCoreNetwork } from '../../electron/src/trading-network';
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
