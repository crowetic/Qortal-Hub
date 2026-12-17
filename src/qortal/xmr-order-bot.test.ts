import { vi } from 'vitest';
vi.mock('asmcrypto.js/asmcrypto.all.js', async (original) => original());
import { expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { publicOffer } from './xmr-at';
import { allowNewXmrFunding } from './xmr-policy';

it('pins the complete seller-first creation bytes produced by the Java assembler', () => {
  const order = publicOffer(
    'QM4MsxTXGNgX6qCFkyWbLT6NmZQAoSJjdi',
    '0.1',
    '0.05',
    241,
    2
  );
  expect(bytesToHex(sha256(order.program))).toBe(
    '94228d769505e3ab12f9a5311296636a4a0b0c72cf524b660c9f6b26709bf187'
  );
});

it('denies deposits for all existing markets and unknown versions', () => {
  for (const market of [undefined, null, 1, 2, 3, '3', 4, NaN])
    expect(allowNewXmrFunding(market)).toBe(false);
});

it('pins the reservation contract independently of the legacy order code', () => {
  const order = publicOffer(
    'QM4MsxTXGNgX6qCFkyWbLT6NmZQAoSJjdi',
    '0.1',
    '0.05',
    241
  );
  expect(bytesToHex(sha256(order.program))).toBe(
    'b3591b1242ee17baef7ce9c38aa7317b133f4b75d3f4c0937040f1d5e199884d'
  );
});
