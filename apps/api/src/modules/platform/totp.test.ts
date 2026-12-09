// The authenticator code (RFC 6238) and the QR code drawn for its set-up.
import { describe, expect, it } from 'vitest';
import { qrMatrix, qrSvg } from './qr.js';
import { base32Decode, base32Encode, otpauthUrl, totpCode, totpStep, verifyTotp } from './totp.js';

// RFC 6238 appendix B, SHA-1: the ASCII secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('authenticator codes (TOTP)', () => {
  it('matches the RFC 6238 test values', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
    expect(totpCode(RFC_SECRET, totpStep(59_000))).toBe('287082');
    expect(totpCode(RFC_SECRET, totpStep(1_111_111_109_000))).toBe('081804');
    expect(totpCode(RFC_SECRET, totpStep(2_000_000_000_000))).toBe('279037');
  });

  it('accepts one step of drift, never an already used step, never a wrong code', () => {
    const now = 1_111_111_109_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), 0, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), 0, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), 0, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), step, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', 0, now)).toBeNull();
    expect(otpauthUrl(RFC_SECRET, 'a@b.example')).toBe(`otpauth://totp/WHIN-MKT:a%40b.example?secret=${RFC_SECRET}&issuer=WHIN-MKT&algorithm=SHA1&digits=6&period=30`);
  });

  it('draws a QR code with the finder patterns, sized for the text', () => {
    const small = qrMatrix('hello');
    expect(small.length).toBe(21);
    const url = qrMatrix(otpauthUrl(RFC_SECRET, 'platform.owner@example.com'));
    expect(url.length).toBeGreaterThan(21);
    // The top-left finder: a dark 7x7 ring around a light ring and a dark 3x3 centre.
    for (const matrix of [small, url]) {
      expect(matrix[0]!.slice(0, 7).every(Boolean)).toBe(true);
      expect(matrix[1]![1]).toBe(false);
      expect(matrix[3]![3]).toBe(true);
      expect(matrix[7]![7]).toBe(false);
    }
    expect(qrSvg('hello')).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 29 29"/);
  });
});
