import {
  TESTNET_HTTP,
  isTradingLocal,
  tradingNodeMatches,
} from '../../electron/src/trading-network';
import {
  getBaseApi,
  getKeyPair,
  getSaveWallet,
} from '../background/background';
import { getSigningContextRevision } from '../utils/chromeStorage';
import { publicKeyBelongsToAddress } from '../encryption/addressKeyCheck';
import { readMoneroWallet, sendMoneroPayment } from './monero-operations';
import { getMoneroWalletContext } from './monero-wallet';
import { readPaymentAnswer } from '../transactions/paymentAnswer';
import { parseDecimalAmount } from '../transactions/paymentSafety';
import {
  bytesToHex as hex,
  hexToBytes,
  randomBytes,
} from '@noble/hashes/utils';
import {
  bid,
  readBid,
  match,
  agreement,
  deploy,
  message,
  signed,
  RESERVE,
  insist as requirePilot,
} from './xmr-at';

export const genesis =
  'HfwvR77ewwFjmfkwokaNRwnDCjbAeL1dzW4tSojsfY83eNZJ1gS7ERYJcckZ9azG8zZFhE6AdGwdTrLQiMh6ahVFi7Z9u4GPoztzDnEciEwC9RtZGZE8BqnDkXsp7A2DQ7RMEiX46uvANGHPCQ2jH2GysV87g1sCRA6FUJaiJPnPWpv';
async function local(path: string, body?: string) {
  const response = await fetch(TESTNET_HTTP + path, {
    method: body ? 'POST' : 'GET',
    body,
    ...(body ? { headers: { 'Content-Type': 'application/json' } } : {}),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(body ? 90000 : 15000),
  });
  requirePilot(response.ok);
  return response;
}
async function network() {
  requirePilot(isTradingLocal(await getBaseApi()));
  const [info, first, status, tip] = await Promise.all(
    ['/admin/info', '/blocks/byheight/1', '/admin/status', '/blocks/last'].map(
      async (path) => (await local(path)).json()
    )
  );
  requirePilot(
    tradingNodeMatches(info) &&
      info.testnetGenesisSignature === genesis &&
      first.signature === genesis &&
      status.numberOfConnections > 0 &&
      status.isSynchronizing === false &&
      status.height > 1 &&
      Number.isSafeInteger(tip.timestamp) &&
      Math.abs(Date.now() - tip.timestamp) < 900000
  );
  return info;
}

type Ask = (prompt: any) => Promise<any>;
let busy = false;
export async function testnetTrade(data: any, ask: Ask) {
  requirePilot(!busy);
  busy = true;
  try {
    return await run(data, ask);
  } finally {
    busy = false;
  }
}

const refPattern = /^[1-9A-HJ-NP-Za-km-z]{86,88}$/;
const txPattern = /^[0-9a-f]{64}$/;
async function run(data: any, ask: Ask) {
  const { leg, ticket, receipt, signature } = data;
  requirePilot(
    [
      'request',
      'deploy',
      'inspect',
      'fund',
      'authorize',
      'claim',
      'refund',
      'sweep',
      'lookup',
    ].includes(leg)
  );
  const revision = getSigningContextRevision();
  const check = async () => {
    const info = await network();
    requirePilot(revision !== null && revision === getSigningContextRevision());
    return info;
  };
  const consent = async (prompt: any) => {
    requirePilot((await ask({ ...prompt, confirmCheckbox: true }))?.accepted);
    await check();
  };
  await check();
  await consent({
    text1: 'Trading testnet · ' + leg,
    text2:
      'Use only disposable test keys. Check local wallet and AT evidence? A peer can strand test funds.',
  });
  const account = (await getSaveWallet()).address0;
  const ctx = await getMoneroWalletContext(check, revision);
  requirePilot(
    account === ctx.qortalAddress && ctx.publicWallet.network === 'stagenet'
  );
  const root = ctx.privateSpendKey;
  const key = await getKeyPair();
  requirePilot(publicKeyBelongsToAddress(key.publicKey, account));
  const wallet = async () => {
    const status = await readMoneroWallet(check, revision);
    requirePilot(
      status.synced &&
        !status.syncing &&
        !status.error &&
        !status.pending &&
        status.address === ctx.publicWallet.address
    );
    return status;
  };
  const prefix = 'qortal-xmr-at-v1/' + account + '/';
  function saved(k: string) {
    return localStorage.getItem(prefix + k);
  }
  function reserve(k: string, value: string) {
    requirePilot(!saved(k));
    localStorage.setItem(prefix + k, value);
    requirePilot(saved(k) === value);
  }
  const describe = (t: ReturnType<typeof readBid>) =>
    t.qort + ' test QORT for ' + t.xmr + ' stagenet XMR';
  const height = async () =>
    (await (await local('/blocks/last')).json()).height;
  if (leg === 'request') {
    requirePilot(
      typeof data.seller === 'string' &&
        /^Q[1-9A-HJ-NP-Za-km-z]{33}$/.test(data.seller) &&
        typeof data.qort === 'string' &&
        /^(0|1)(\.\d{1,8})?$/.test(data.qort) &&
        typeof data.xmr === 'string' &&
        /^(0|1)(\.\d{1,12})?$/.test(data.xmr)
    );
    await consent({
      text1: 'Sign a test trade request? No funds move.',
      text2: 'Seller ' + data.seller,
      highlightedText:
        data.qort + ' test QORT for ' + data.xmr + ' stagenet XMR',
    });
    const request = bid(
      data.qort,
      data.xmr,
      data.seller,
      key.privateKey,
      root,
      hex(randomBytes(16))
    );
    const t = readBid(request);
    reserve(t.id + '/request', request);
    return { request };
  }
  if (leg === 'lookup') {
    const t = readBid(ticket);
    requirePilot(account === t.buyer || account === t.seller);
    return { signature: saved(t.id + '/lock'), receipt: saved(t.id + '/fund') };
  }
  async function submit(
    type: 16 | 17,
    body: Uint8Array,
    id: string,
    label: string,
    summary: string,
    guard: () => Promise<void>,
    lock = 0n
  ) {
    const prior = saved(id);
    const intent = JSON.parse(saved(id + '/intent') || 'null');
    requirePilot(!prior || (type === 17 && intent?.signature === prior));
    const kind = type === 16 ? 'DEPLOY_AT' : 'MESSAGE';
    const unit = await (
      await local('/transactions/unitfee?txType=' + kind)
    ).json();
    requirePilot(Number.isSafeInteger(unit) && unit > 0 && unit <= 1000000);
    const fee = BigInt(unit * Math.ceil((body.length + 184) / 1024));
    const balance = parseDecimalAmount(
      (await (await local('/addresses/balance/' + account)).text()).trim(),
      { allowZero: true }
    );
    requirePilot(balance.atomic >= fee + lock + (type === 16 ? 2000000n : 0n));
    await consent({
      text1: label,
      text2: summary,
      fee: (Number(fee) / 1e8).toFixed(8),
    });
    const reference =
      intent?.reference ??
      (await (await local('/addresses/lastreference/' + account)).text());
    await guard();
    await check();
    const time = intent?.time ?? Date.now();
    const tx = signed(
      type,
      body,
      key.privateKey,
      reference,
      time,
      BigInt(unit)
    );
    requirePilot(tx.fee === fee);
    if (prior) requirePilot(tx.signature === prior);
    else {
      if (!intent)
        reserve(
          id + '/intent',
          JSON.stringify({ time, reference, signature: tx.signature })
        );
      else requirePilot(intent.signature === tx.signature);
      reserve(id, tx.signature);
    }
    const response = await local('/transactions/process?apiVersion=2', tx.raw);
    requirePilot(
      readPaymentAnswer(await response.json(), tx.signature) === 'sent'
    );
    return { signature: tx.signature };
  }
  if (leg === 'deploy') {
    const t = readBid(ticket);
    requirePilot(t.seller === account);
    const status = await wallet();
    const description = agreement(
      ticket,
      root,
      Math.max(1, status.daemonHeight - 25),
      (await height()) + 240
    );
    const at = match(description, account, root);
    return submit(
      16,
      deploy(description, at.program, t.amount),
      t.id + '/lock',
      'Deploy the XMR AT and lock ' +
        t.qort +
        ' + 0.1 test QORT execution reserve?',
      describe(t) + ' · Buyer ' + t.buyer + ' · Deadline ' + at.deadline,
      async () => requirePilot((await height()) + 210 < at.deadline),
      t.amount + RESERVE
    );
  }
  requirePilot(typeof signature === 'string' && refPattern.test(signature));
  const read = async () => (await local('/at/xmr/' + signature)).json();
  const state = await read();
  const at = match(state.description, account, root);
  const t = at.terms;
  const role = at.seller ? 'seller' : 'buyer';
  const phase = ['Locked', 'Authorized', 'Paid', 'Refunded'][state.mode];
  const valid = (s: any) => {
    requirePilot(
      s.description === state.description &&
        s.at === state.at &&
        s.seller === t.seller &&
        s.creation === hex(at.program) &&
        s.amount === String(t.amount + RESERVE) &&
        Number.isSafeInteger(s.height) &&
        s.height >= s.deployed &&
        s.deployed > 0 &&
        Number.isInteger(s.mode) &&
        s.mode >= 0 &&
        s.mode <= 3 &&
        s.finished === s.mode >= 2 &&
        s.paid === (s.mode === 2 ? String(t.amount) : '0')
    );
  };
  valid(state);
  const id = t.id + '/';
  const summary = describe(t) + ' · AT ' + state.at;
  if (leg === 'inspect') {
    return {
      phase,
      role,
      confirmed: state.confirmed === true,
      at: state.at,
      deadline: at.deadline,
      height: state.height,
      amount: t.qort,
      xmr: t.xmr,
      buyer: t.buyer,
      seller: t.seller,
      locked: state.balance,
      paid: state.paid,
      txId: state.mode === 0 ? saved(id + 'fund') : state.txid,
      lastMessage:
        saved(id + 'claim') || saved(id + 'refund') || saved(id + 'authorize'),
    };
  }
  // One bid binds to one deployment. Never reuse a share after disclosure.
  const bound = saved(id + 'lock');
  if (at.seller) requirePilot(bound === signature);
  else
    requirePilot(
      saved(id + 'request') ===
        state.description.split('|').slice(0, 11).join('|') &&
        (bound === signature || (!bound && leg === 'fund'))
    );
  const guard = async (mode: number, margin: number) => {
    const fresh = await read();
    valid(fresh);
    requirePilot(
      fresh.mode === mode &&
        fresh.confirmed === true &&
        fresh.txid === state.txid &&
        fresh.witness === state.witness &&
        (mode >= 2 ||
          (margin < 0
            ? (mode === 0 &&
                !saved(id + 'authorize') &&
                !saved(id + 'authorize/intent')) ||
              fresh.height >= at.deadline
            : fresh.height + margin < at.deadline &&
              BigInt(fresh.balance) >= t.amount + 1000000n))
    );
    await check();
  };
  if (leg === 'fund') {
    requirePilot(!at.seller && !bound && !saved(id + 'fund'));
    await guard(0, 120);
    const status = await wallet();
    const claimBalance = parseDecimalAmount(
      (await (await local('/addresses/balance/' + account)).text()).trim(),
      { allowZero: true }
    );
    requirePilot(
      claimBalance.atomic >= 1000000n &&
        refPattern.test(
          await (await local('/addresses/lastreference/' + account)).text()
        )
    );
    requirePilot(
      at.restore <= status.daemonHeight &&
        BigInt(status.unlockedBalanceAtomic) > BigInt(t.atomic)
    );
    const txId = await sendMoneroPayment(
      { recipient: at.address, amount: t.xmr, maxFee: '0.01' },
      check,
      (prompt) =>
        ask({
          ...prompt,
          text1:
            'Fund joint XMR output for ' +
            summary +
            '? Seller participation is needed for refunds.',
        }),
      async (tx) => {
        await guard(0, 120);
        requirePilot(txPattern.test(tx));
        reserve(id + 'lock', signature);
        reserve(id + 'fund', tx);
      }
    );
    requirePilot(txId === saved(id + 'fund'));
    return { receipt: txId };
  }
  if (leg === 'refund') {
    requirePilot(
      at.seller &&
        (state.mode === 0 || state.mode === 1) &&
        ((!saved(id + 'authorize') && !saved(id + 'authorize/intent')) ||
          state.height >= at.deadline)
    );
    return submit(
      17,
      message(state.at, at.seed),
      id + 'refund',
      'Cancel or refund and reveal your one-time refund share?',
      summary,
      () => guard(state.mode, -1)
    );
  }
  const txId =
    leg === 'authorize'
      ? receipt
      : leg === 'sweep' && state.mode === 3
        ? saved(id + 'fund')
        : state.txid;
  requirePilot(
    typeof txId === 'string' && txPattern.test(txId) && !/^0+$/.test(txId)
  );
  const observe = async (spend?: string) => {
    const result = await window.moneroWallet.joint(ctx.publicWallet.address, {
      address: at.address,
      view: at.privateViewKey,
      restore: at.restore,
      amountAtomic: t.atomic,
      txId,
      spend,
    });
    requirePilot(result?.result?.txId === txId && result.result.depth >= 10);
    await check();
    return result.result;
  };
  if (leg === 'sweep') {
    requirePilot(at.seller ? state.mode === 2 : state.mode === 3);
    await guard(state.mode, 0);
    const spend = at.unlock(state.witness);
    await consent({
      text1:
        'Sweep to your stagenet wallet or retry the same signed sweep? Fee limit 0.01 XMR.',
      text2: summary,
      highlightedText: ctx.publicWallet.address,
    });
    await guard(state.mode, 0);
    const result = await observe(spend);
    requirePilot(result.sweep && txPattern.test(result.sweep));
    return { sweep: result.sweep, confirmed: result.confirmed === true };
  }
  const authorize = leg === 'authorize';
  if (authorize)
    requirePilot(!saved(id + 'refund') && !saved(id + 'refund/intent'));
  requirePilot(
    authorize
      ? at.seller
      : leg === 'claim' && !at.seller && saved(id + 'fund') === txId
  );
  const guardLock = () => guard(authorize ? 0 : 1, authorize ? 60 : 20);
  await guardLock();
  return submit(
    17,
    message(state.at, authorize ? hexToBytes(txId) : at.seed),
    id + leg,
    authorize
      ? 'Authorize the XMR deposit after a fresh joint scan?'
      : 'Claim QORT and reveal your one-time claim share after a fresh joint scan?',
    summary + ' · ' + txId,
    async () => {
      await observe();
      await guardLock();
    }
  );
}
