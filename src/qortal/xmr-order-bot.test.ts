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
    241
  );
  expect(bytesToHex(sha256(order.program))).toBe(
    '94228d769505e3ab12f9a5311296636a4a0b0c72cf524b660c9f6b26709bf187'
  );
  expect(allowNewXmrFunding).toBe(false);
});
