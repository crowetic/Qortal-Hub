// A release switch must not retroactively permit deposits into old contracts.
// A future market needs an independently verifiable recovery protocol before
// joining this set. V1, V2 and V3 all require a seller secret after activation.
const recoveryMarkets = new Set<number>();

export const allowNewXmrFunding = (market: unknown): boolean =>
  typeof market === 'number' && recoveryMarkets.has(market);
