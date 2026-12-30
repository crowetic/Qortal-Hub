import { expect, it } from 'vitest';
import { invokeHosted } from '../../daemon/src/hosted/rpc';
import { computeP2pHealth } from '../../src/lib/p2pHealth';

it('reports distinct remote peers and receiving stability to hosted Hub', async () => {
  let state = 'ready';
  let stableMs = 29_999;
  const worker = {
    active: true,
    principal: { address: 'local' },
    bridge: {
      getState: () => state,
      getLocalDestinationHash: () => 'SELF',
      getOverlayLinkSnapshots: () =>
        ['self', '', 'remote', ' REMOTE ', 'other'].map((peerPresenceHash) => ({
          peerPresenceHash,
        })),
      getConnectivitySnapshot: () => ({
        overlayLinksConnected: 5,
        overlayLinksReceivingConnected: 1,
        overlayLinksReceivingStableMs: stableMs,
        overlayLinksOutboundConnected: 2,
        overlayLinksInboundConnected: 1,
      }),
    },
  };
  const status = () =>
    invokeHosted(worker as any, 'transport:status', [], () => {});
  const initial = await status();
  expect(initial).toMatchObject({
    p2pActiveOverlayPeers: 2,
    p2pOutboundOverlayPeers: 2,
    p2pInboundOverlayPeers: 1,
    overlayLinksConnected: 5,
  });
  expect(computeP2pHealth(initial)).toBe('low');
  stableMs = 30_000;
  expect(computeP2pHealth(await status())).toBe('good');
  state = 'stopped';
  expect(computeP2pHealth(await status())).toBe('bad');
});
