import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function resolveEncryptionKey(): Buffer {
  const dedicated = process.env['KYC_ENCRYPTION_KEY']?.trim();
  if (dedicated) {
    return createHash('sha256').update(dedicated).digest();
  }
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('KYC_ENCRYPTION_KEY is required in production to encrypt KYC numbers');
  }
  const fallbackSecret = process.env['BETTER_AUTH_SECRET']?.trim();
  if (!fallbackSecret) {
    throw new Error('KYC_ENCRYPTION_KEY or BETTER_AUTH_SECRET must be set');
  }
  return createHash('sha256').update(`kyc-dev:${fallbackSecret}`).digest();
}

/**
 * Encrypts a sensitive KYC identifier (e.g., PAN, DL, GSTIN) using AES-256-GCM.
 * Binary format: [12-byte IV][16-byte Auth Tag][ciphertext]
 */
export function encryptKycNumber(plaintext: string): { encrypted: Buffer; last4: string } {
  const normalized = plaintext.replace(/\s+/g, '').toUpperCase();
  const key = resolveEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encrypted: Buffer.concat([iv, authTag, ciphertext]),
    last4: normalized.slice(-4),
  };
}

/**
 * Decrypts a value previously produced by `encryptKycNumber`.
 * Only call inside audited admin review flows.
 */
export function decryptKycNumber(payload: Buffer): string {
  if (payload.length <= IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('Invalid encrypted KYC payload');
  }
  const key = resolveEncryptionKey();
  const iv = payload.subarray(0, IV_LENGTH);
  const authTag = payload.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = payload.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
