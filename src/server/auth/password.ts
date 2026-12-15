import crypto from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt';
const SCRYPT_KEY_LEN = 64;
const TEMP_PASSWORD_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/**
 * Hashes a user password with a random 16-byte salt using Node's scrypt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN).toString('hex');
  return `${SCRYPT_PREFIX}$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash in constant time.
 */
export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== SCRYPT_PREFIX) return false;

  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;

  return crypto.timingSafeEqual(derived, expectedBuf);
}

/**
 * Generates an unambiguous temporary password for newly approved students.
 */
export function generateTemporaryPassword(): string {
  const chars: string[] = [];
  for (let i = 0; i < 8; i++) {
    const idx = crypto.randomInt(0, TEMP_PASSWORD_CHARSET.length);
    chars.push(TEMP_PASSWORD_CHARSET[idx]);
  }
  return `UB-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/**
 * Generates a 6-digit numeric verification code for email-based password reset.
 */
export function generateVerificationCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashVerificationCode(code: string, providedSalt?: string): { hash: string; salt: string } {
  const salt = providedSalt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHmac('sha256', salt).update(code).digest('hex');
  return { hash, salt };
}

export function verifyVerificationCode(code: string, salt: string, storedHash: string): boolean {
  const { hash } = hashVerificationCode(code, salt);
  const actualBuf = Buffer.from(hash, 'hex');
  const expectedBuf = Buffer.from(storedHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}
