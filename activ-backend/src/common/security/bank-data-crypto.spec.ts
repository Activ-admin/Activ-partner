import { decryptBankAccountNumber, encryptBankAccountNumber } from './bank-data-crypto';

describe('bank data encryption', () => {
  const current = Buffer.alloc(32, 1).toString('base64');
  const previous = Buffer.alloc(32, 2).toString('base64');

  it('round-trips authenticated ciphertext without retaining plaintext', () => {
    const encrypted = encryptBankAccountNumber('1234567890', current);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain('1234567890');
    expect(decryptBankAccountNumber(encrypted, [current])).toBe('1234567890');
  });

  it('supports a controlled previous key and rejects unrelated keys', () => {
    const encrypted = encryptBankAccountNumber('1234567890', previous);
    expect(decryptBankAccountNumber(encrypted, [current, previous])).toBe('1234567890');
    expect(() => decryptBankAccountNumber(encrypted, [current])).toThrow(/cannot be decrypted/);
  });
});
