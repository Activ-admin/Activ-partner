import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

function key(value: string | undefined): Buffer {
  const decoded = value ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (decoded.length !== 32) {
    throw new Error('BANK_DATA_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
  }
  return decoded;
}

export function encryptBankAccountNumber(value: string, configuredKey: string | undefined): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(configuredKey), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ciphertext.toString('base64')].join(':');
}

export function decryptBankAccountNumber(value: string, configuredKeys: Array<string | undefined>): string {
  const [version, iv, tag, ciphertext] = value.split(':');
  if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Unsupported encrypted bank data');
  for (const configuredKey of configuredKeys.filter(Boolean)) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key(configuredKey), Buffer.from(iv, 'base64'));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      // Try the controlled previous key during rotation.
    }
  }
  throw new Error('Bank account data cannot be decrypted with the configured key');
}
