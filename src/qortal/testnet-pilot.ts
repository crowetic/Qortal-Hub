import { isHubLocked } from '../atoms/presence';
import { allowNewXmrFunding } from './xmr-policy';
import {
  jobSignatures,
  journal,
  nextAction,
  publicTerms,
  receiptPattern,
  validBid,
  validateOrder,
} from './xmr-order-bot';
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
  concatBytes,
  utf8ToBytes,
} from '@noble/hashes/utils';
import {
  bid,
  deploymentAddress,
  bidId,
  marketMessage,
  publicOffer,
  selection,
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
async function run(data: any, ask: Ask, botAccount?: string) {
  let { leg, receipt } = data;
  const { ticket, signature } = data;
  const automated = !!botAccount;
  if (leg === 'orders') {
    const offset = data.offset ?? 0;
    requirePilot(
      Number.isSafeInteger(offset) && offset >= 0 && offset <= 1000000
    );
    await network();
    const result = await (
      await local('/at/xmr/orders?offset=' + offset)
    ).json();
    await network();
    requirePilot(result.market === 3);
    return result;
  }
  requirePilot(
    [
      'request',
      'jobs',
      'sellV3',
      'buyV3',
      'cancel',
      'deploy',
      'inspect',
      'fund',
      'authorize',
      'claim',
      'refund',
      'sweep',
      'lookup',
    ].includes(leg) ||
      (automated && leg === 'tick')
  );
  const revision = getSigningContextRevision();
  const check = async () => {
    const info = await network();
    requirePilot(
      !isHubLocked() &&
        revision !== null &&
        revision === getSigningContextRevision()
    );
    return info;
  };
  const consent = async (prompt: any) => {
    if (automated) {
      await check();
      return;
    }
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
  requirePilot(!automated || account === botAccount);
  const jobs = journal(account, root);
  if (leg === 'jobs')
    return {
      account,
      jobs: jobSignatures(account).map((signature) => ({
        ...jobs.load(signature),
        stage: jobs.status(signature),
      })),
    };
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
    lock = 0n,
    register?: (signature: string, raw: string) => void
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
    requirePilot(
      balance.atomic >=
        fee +
          lock +
          (type === 16 ? (leg === 'sellV3' ? 4000000n : 2000000n) : 0n)
    );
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
    register?.(tx.signature, tx.raw);
    await check();
    const response = await local('/transactions/process?apiVersion=2', tx.raw);
    requirePilot(
      readPaymentAnswer(await response.json(), tx.signature) === 'sent'
    );
    return { signature: tx.signature };
  }
  if (leg === 'sellV3') {
    const checkSupport = async () => {
      const book = await (await local('/at/xmr/orders?offset=0')).json();
      requirePilot(book.market === 3 && Array.isArray(book.orders));
    };
    await checkSupport();
    const { qort, xmr } = data;
    const deadline = (await height()) + 480;
    const offer = publicOffer(account, qort, xmr, deadline);
    await wallet();
    const key = 'sell/' + hex(randomBytes(16));
    return submit(
      16,
      deploy(
        'qx3|' + qort + '|' + xmr + '|' + deadline,
        offer.program,
        offer.amount
      ),
      key,
      'List ' +
        qort +
        ' QORT for ' +
        xmr +
        ' stagenet XMR? Locks an additional 0.1 QORT reserve.',
      'Hub can select a buyer while unlocked. Unactivated reservations expire automatically. Up to 0.02 QORT per message. ' +
        (allowNewXmrFunding(3)
          ? 'Authorize verified XMR, sweep payment to this wallet (fee up to 0.01 XMR) and reveal the refund share at expiry if activated. '
          : 'Funding paused. ') +
        'Deadline ' +
        deadline,
      async () => {
        await checkSupport();
        requirePilot((await height()) + 450 < deadline);
      },
      offer.amount + RESERVE,
      (signature, raw) =>
        jobs.save({
          seller: account,
          qort,
          xmr,
          deadline,
          signature,
          at: deploymentAddress(raw),
          settlement: allowNewXmrFunding(3),
          role: 'seller',
        })
    );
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
  requirePilot(leg !== 'fund' || allowNewXmrFunding(state.market));
  const marketId = 'order/' + signature + '/';
  const market = state.market === 2 || state.market === 3;
  if (market) {
    const offer = validateOrder(state, signature);
    const terms = publicTerms(state);
    const summary =
      state.qort +
      ' test QORT for ' +
      state.xmr +
      ' stagenet XMR · AT ' +
      state.at +
      ' · deadline ' +
      state.deadline;
    const seller = state.seller === account;
    const freshOpen = async (margin: number) => {
      const current = await read();
      validateOrder(current, signature);
      requirePilot(
        current.at === state.at &&
          current.creation === state.creation &&
          current.confirmed &&
          current.mode === 4 &&
          current.height + margin < current.deadline &&
          BigInt(current.balance) >= offer.amount + 1000000n
      );
      return current;
    };
    if (leg === 'inspect' && [4, 5].includes(state.mode)) {
      return {
        ...terms,
        at: state.at,
        phase: state.mode === 4 ? 'Listed' : 'Cancelled',
        height: state.height,
        confirmed: state.confirmed,
      };
    }
    if (leg === 'buyV3') {
      requirePilot(
        state.market === 3 && !seller && state.mode === 4 && state.confirmed
      );
      await freshOpen(150);
      await wallet();
      await consent({
        text1: 'Sign a public bid for this offer? No XMR will be sent.',
        text2: summary + ' · Seller ' + state.seller,
      });
      const nonce = bidId(signature, account);
      const request = bid(
        state.qort,
        state.xmr,
        state.seller,
        key.privateKey,
        root,
        nonce
      );
      validBid(state, request, account);
      const prior = saved(nonce + '/request');
      requirePilot(
        !prior || (prior === request && saved(marketId + 'bid/intent'))
      );
      return submit(
        17,
        marketMessage(state.at, utf8ToBytes(request)),
        marketId + 'bid',
        (prior ? 'Resend this identical bid? ' : 'Public bid. No XMR sent. ') +
          (allowNewXmrFunding(3)
            ? 'After separate funding approval, Hub may announce the deposit, claim, relay a verified refund after expiry and sweep to this wallet while unlocked. Fees up to 0.01 QORT per message and 0.01 XMR per sweep.'
            : 'XMR funding paused.'),
        summary + ' · Seller ' + state.seller,
        async () => {
          await freshOpen(150);
        },
        0n,
        () => {
          if (!prior) reserve(nonce + '/request', request);
          jobs.save({
            ...terms,
            signature,
            at: state.at,
            settlement: allowNewXmrFunding(3),
            role: 'buyer',
          });
        }
      );
    }
    if (leg === 'cancel') {
      requirePilot(
        seller && state.mode === 4 && !saved(marketId + 'selection')
      );
      return submit(
        17,
        marketMessage(state.at, Uint8Array.of(0)),
        marketId + 'cancel',
        'Cancel your open offer?',
        summary,
        async () => {
          await freshOpen(0);
        }
      );
    }
    if (automated) {
      const job = jobs.load(signature);
      requirePilot(
        job.at === state.at &&
          JSON.stringify(publicTerms(job)) === JSON.stringify(terms)
      );
      // A public refund can vanish from Core on a reorg. Capture the validated
      // witness below, but still wait for confirmation before spending.
      if (
        !state.confirmed &&
        !(state.market === 3 && state.mode === 3 && !seller)
      )
        return jobs.mark(signature, 'Confirming');
      if (state.mode === 5) return jobs.mark(signature, 'Cancelled');
      if (state.mode === 4) {
        if (state.market === 2)
          return jobs.mark(signature, seller ? 'Listed' : 'Waiting for expiry');
        if (!seller || state.deadline - state.height <= 150)
          return jobs.mark(signature, 'Waiting for selection or expiry');
        if (saved(marketId + 'cancel/intent'))
          return jobs.mark(signature, 'Cancellation pending');
        let description = saved(marketId + 'selection');
        if (!description) {
          if (!state.messages.length) return jobs.mark(signature, 'Listed');
          const status = await wallet();
          for (const msg of [...state.messages].reverse()) {
            try {
              validBid(state, msg.ticket, msg.from);
              const candidate = agreement(
                msg.ticket,
                root,
                Math.max(1, status.daemonHeight - 25),
                state.deadline
              );
              match(candidate, account, root);
              description = candidate;
              break;
            } catch {
              continue;
            }
          }
          if (!description) return jobs.mark(signature, 'Listed');
          reserve(marketId + 'selection', description);
        }
        const selected = match(description, account, root);
        const selectedTicket = description.split('|').slice(0, 11).join('|');
        validBid(state, selectedTicket, selected.terms.buyer);
        requirePilot(selected.deadline === state.deadline);
        const lockId = selected.terms.id + '/lock';
        if (!saved(lockId)) reserve(lockId, signature);
        requirePilot(saved(lockId) === signature);
        jobs.mark(signature, 'Selecting buyer');
        return submit(
          17,
          marketMessage(state.at, selection(description, selected.program)),
          marketId + 'select',
          'Select buyer',
          summary,
          async () => {
            const fresh = await freshOpen(150);
            requirePilot(
              fresh.messages.some(
                (m: any) =>
                  m.from === selected.terms.buyer && m.ticket === selectedTicket
              )
            );
          }
        );
      }
      if (
        !seller &&
        readBid(state.description.split('|').slice(0, 11).join('|')).buyer !==
          account
      )
        return jobs.mark(signature, 'Another buyer selected');
    }
  } else requirePilot(!automated && state.market === undefined);
  const at = match(state.description, account, root);
  const t = at.terms;
  const role = at.seller ? 'seller' : 'buyer';
  const phase = ['Locked', 'Authorized', 'Paid', 'Refunded'][state.mode];
  if (market) {
    validBid(
      state,
      state.description.split('|').slice(0, 11).join('|'),
      t.buyer
    );
    requirePilot(
      state.deadline === at.deadline &&
        (!at.seller || saved(marketId + 'selection') === state.description)
    );
  }
  if (state.market === 3 && [6, 7].includes(state.mode)) {
    requirePilot(
      state.binding === hex(at.program.slice(-336, -208)) &&
        state.paid === '0' &&
        state.txid === '0'.repeat(64) &&
        state.witness === '0'.repeat(64)
    );
    // Neither a bid nor a match permits arming the AT. No recovery artifact
    // exists yet. Only observe this reservation, never publish a witness.
    const label =
      state.mode === 6 ? 'Reserved · funding paused' : 'Reservation expired';
    if (automated) return jobs.mark(signature, label);
    requirePilot(leg === 'inspect');
    return {
      ...publicTerms(state),
      at: state.at,
      phase: label,
      role,
      confirmed: state.confirmed,
      height: state.height,
      buyer: t.buyer,
    };
  }
  const id = t.id + '/';
  const recoveryKey = marketId + 'observed-refund';
  const valid = (s: any) => {
    if (market) {
      validateOrder(s, signature);
      requirePilot(
        s.market === state.market &&
          s.creation === state.creation &&
          s.binding === hex(at.program.slice(-336, -208))
      );
    } else requirePilot(s.creation === hex(at.program));
    requirePilot(
      s.description === state.description &&
        s.at === state.at &&
        s.seller === t.seller &&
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
    // Even a manual inspection or the last read before a signature can be
    // the only opportunity to observe a subsequently orphaned refund.
    if (s.market === 3 && s.mode === 3 && !at.seller && saved(id + 'fund')) {
      const job = jobs.load(signature);
      requirePilot(
        job.settlement &&
          job.at === s.at &&
          job.role === 'buyer' &&
          saved(id + 'lock') === signature &&
          receiptPattern.test(saved(id + 'fund') || '')
      );
      // Persist only the already exposed witness. Verify both its hash and
      // spend key before storage and recheck on every use.
      at.unlock(s.witness);
      if (!saved(recoveryKey)) reserve(recoveryKey, s.witness);
      else requirePilot(saved(recoveryKey) === s.witness);
    }
  };
  valid(state);
  const summary = describe(t) + ' · AT ' + state.at;
  if (automated) {
    const funded = saved(id + 'fund');
    if (
      state.market === 3 &&
      !at.seller &&
      funded &&
      jobs.load(signature).settlement
    ) {
      const seen = saved(recoveryKey);
      requirePilot(
        saved(id + 'lock') === signature && receiptPattern.test(funded)
      );
      if (state.mode === 3) {
        if (!state.confirmed) return jobs.mark(signature, 'Confirming refund');
      } else if (seen) {
        at.unlock(seen);
        requirePilot(
          state.mode < 2 && !saved(id + 'claim/intent') && !saved(id + 'claim')
        );
        if (state.height < at.deadline + 2)
          return jobs.mark(signature, 'Refund observed · waiting for expiry');
        jobs.mark(signature, 'Relaying observed refund');
        return submit(
          17,
          message(state.at, hexToBytes(seen)),
          marketId + 'relay',
          'Relay verified refund',
          summary,
          async () => {
            const current = await read();
            valid(current);
            requirePilot(
              current.confirmed &&
                current.mode === state.mode &&
                current.txid === state.txid &&
                current.height >= at.deadline + 2 &&
                !saved(id + 'claim/intent') &&
                !saved(id + 'claim')
            );
          }
        );
      }
    }
    const notice = state.messages.find(
      (m: any) => m.from === t.buyer && receiptPattern.test(m.receipt)
    );
    const step = nextAction({
      phase: state.mode,
      confirmed: state.confirmed,
      left: state.deadline - state.height,
      seller: at.seller,
      funded: !!funded,
      hasReceipt: !!notice,
      sentReceipt: !!funded && notice?.receipt === funded,
      authorized: !!saved(id + 'authorize/intent'),
    });
    if (step === 'Sweep' && saved(id + 'swept') === state.witness)
      return jobs.mark(signature, 'Swept');
    jobs.mark(
      signature,
      step === 'Funding approval required' && !allowNewXmrFunding(state.market)
        ? 'Funding paused'
        : step
    );
    // A change to release policy must never expand a pre-existing grant.
    if (step === 'Refund') {
      if (state.market === 3 && !jobs.load(signature).settlement)
        return jobs.mark(signature, 'Hold · activation outside Hub');
      leg = 'refund';
    } else if (!jobs.load(signature).settlement) return;
    else if (step === 'Notify') {
      requirePilot(
        receiptPattern.test(funded) && saved(id + 'lock') === signature
      );
      return submit(
        17,
        marketMessage(
          state.at,
          concatBytes(Uint8Array.of(2), hexToBytes(funded))
        ),
        id + 'notice',
        'Announce deposit',
        summary,
        async () => {
          const latest = await read();
          valid(latest);
          requirePilot(latest.confirmed && latest.mode === 0);
        }
      );
    } else if (step === 'Authorize') {
      leg = 'authorize';
      receipt = notice.receipt;
    } else if (step === 'Claim') leg = 'claim';
    else if (step === 'Sweep') leg = 'sweep';
    else return;
  }
  if (market && ['authorize', 'claim', 'sweep'].includes(leg)) {
    const job = jobs.load(signature);
    requirePilot(job.settlement && job.at === state.at && job.role === role);
  }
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
            ? (!automated &&
                mode === 0 &&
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
    if (market) {
      const job = jobs.load(signature);
      requirePilot(
        job.settlement && job.at === state.at && job.role === 'buyer'
      );
    }
    await guard(0, 120);
    const status = await wallet();
    const claimBalance = parseDecimalAmount(
      (await (await local('/addresses/balance/' + account)).text()).trim(),
      { allowZero: true }
    );
    requirePilot(
      claimBalance.atomic >= (market ? 2000000n : 1000000n) &&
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
    if (result.confirmed && !saved(id + 'swept'))
      reserve(id + 'swept', state.witness);
    if (automated)
      jobs.mark(signature, result.confirmed ? 'Swept' : 'Sweep pending');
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
  const guardLock = async () => {
    if (!authorize) requirePilot(!saved(marketId + 'observed-refund'));
    await guard(authorize ? 0 : 1, authorize ? 60 : 20);
  };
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

let cursor = 0;
// Hub owns the timer. No Q-App data or network response can grant authority.
export async function progressXmrOrders() {
  if (
    busy ||
    isHubLocked() ||
    getSigningContextRevision() === null ||
    !isTradingLocal(await getBaseApi())
  )
    return;
  const account = (await getSaveWallet())?.address0;
  if (!account) return;
  const orders = jobSignatures(account);
  if (!orders.length || busy) return;
  const signature = orders[cursor++ % orders.length];
  busy = true;
  try {
    await run(
      { leg: 'tick', signature },
      async () => {
        throw Error('Unexpected wallet prompt');
      },
      account
    );
  } catch {
    // A node switch, wallet lock, missing deployment or failed scan never
    // authorizes a fallback transaction. Reconcile from confirmed state.
    journal(account, '').mark(
      signature,
      'Hold · check node, wallet and transaction status'
    );
  } finally {
    busy = false;
  }
}
