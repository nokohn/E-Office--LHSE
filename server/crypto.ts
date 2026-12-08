import crypto from 'node:crypto';

const EPHEMERAL_ENCRYPTION_KEY = crypto.randomBytes(32);
const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (!raw) return EPHEMERAL_ENCRYPTION_KEY;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

export function getSigningSecret(): string {
  return process.env.SESSION_SECRET?.trim() || EPHEMERAL_SIGNING_SECRET;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function validatePasswordStrength(password: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (password.length < 10) errors.push('min_length_10');
  if (!/[A-Z]/.test(password)) errors.push('uppercase_required');
  if (!/[a-z]/.test(password)) errors.push('lowercase_required');
  if (!/[0-9]/.test(password)) errors.push('digit_required');
  if (!/[^A-Za-z0-9]/.test(password)) errors.push('symbol_required');
  return { valid: errors.length === 0, errors };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function encryptSensitiveField(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveField(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) return '';
  try {
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const data = Buffer.from(dataHex, 'hex');
    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

// RFC 6238 TOTP (Base32 secret, 30s period, 6 digits, HMAC-SHA1)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(length = 20): string {
  const bytes = crypto.randomBytes(length);
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    output += BASE32_ALPHABET[bytes[i] % 32];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.replace(/=+$/, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const key = decodeBase32(secret);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secret: string,
  token: string,
  timestampMs = Date.now(),
  window = 1
): boolean {
  const normalized = token.trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  for (let offset = -window; offset <= window; offset++) {
    const candidate = generateTotpCode(secret, timestampMs + offset * 30_000);
    if (
      crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(normalized))
    ) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(email: string, secret: string, issuer = 'E-Office LLHSE'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function signDownloadToken(
  departmentId: string,
  docId: string,
  fileId: string,
  userId: string,
  expiresAtMs: number
): string {
  const payload = `${departmentId}:${docId}:${fileId}:${userId}:${expiresAtMs}`;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  return `${expiresAtMs}.${sig}`;
}

export function verifyDownloadToken(
  token: string,
  departmentId: string,
  docId: string,
  fileId: string,
  userId: string
): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const expiresAtMs = Number(parts[0]);
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) return false;
  const expected = signDownloadToken(departmentId, docId, fileId, userId, expiresAtMs);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeDocumentIntegrityHash(doc: {
  docNumber: string;
  type: string;
  departmentId: string;
  subjectEn: string;
  subjectLo: string;
  senderEn: string;
  receiverEn: string;
  contentEn: string;
  contentLo: string;
  attachments: Array<{ sha256: string }>;
}): string {
  const canonical = JSON.stringify({
    docNumber: doc.docNumber,
    type: doc.type,
    departmentId: doc.departmentId,
    subjectEn: doc.subjectEn,
    subjectLo: doc.subjectLo,
    senderEn: doc.senderEn,
    receiverEn: doc.receiverEn,
    contentEn: doc.contentEn,
    contentLo: doc.contentLo,
    attachmentHashes: doc.attachments.map((a) => a.sha256).sort(),
  });
  return sha256Hex(canonical);
}
