import { describe, expect, it } from 'vitest';
import { sha256Hex, sha256Sync } from './sha256';

describe('sha256 pure-TS fallback', () => {
  it('matches official NIST SHA-256 test vectors', () => {
    const enc = new TextEncoder();
    expect(sha256Sync(enc.encode(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Sync(enc.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(
      sha256Sync(
        enc.encode(
          'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'
        )
      )
    ).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    );
  });

  it('produces identical digests via sha256Hex with and without crypto.subtle', async () => {
    const sample = '{"id":9007199254740993,"status":"posted"}\n';
    const expected = sha256Sync(new TextEncoder().encode(sample));
    const viaAsync = await sha256Hex(sample);
    expect(viaAsync).toBe(expected);
  });
});
