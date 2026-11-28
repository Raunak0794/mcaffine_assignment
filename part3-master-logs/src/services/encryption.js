'use strict';
/**
 * AES-256-GCM encrypt / decrypt helpers for Shopify access tokens.
 *
 * Key:  32 bytes from ENCRYPTION_KEY env var (64 hex chars).
 * IV:   12 random bytes per encryption (GCM recommended size).
 * Tag:  16 bytes authentication tag (GCM default).
 *
 * Stored fields: { encrypted (hex), iv (hex), tag (hex) }
 * The plaintext token is NEVER logged.
 */

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit IV — GCM best practice
const TAG_LENGTH = 16;

/**
 * Load the 32-byte key from ENCRYPTION_KEY env.
 * Throws on missing / wrong-length value so misconfiguration is caught at startup.
 */
function loadKey() {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error(
      'ENCRYPTION_KEY must be a 64-character hex string (32 bytes). ' +
        'Generate: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypt a plaintext string.
 * @param {string} plaintext  The access token to protect.
 * @returns {{ encrypted: string, iv: string, tag: string }}  All hex-encoded.
 */
function encrypt(plaintext) {
  const key = loadKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return {
    encrypted: encrypted.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
  };
}

/**
 * Decrypt a previously encrypted token.
 * @param {string} encryptedHex  Ciphertext (hex).
 * @param {string} ivHex         IV (hex).
 * @param {string} tagHex        GCM auth tag (hex).
 * @returns {string}  Plaintext access token.
 * @throws if the tag does not authenticate (tamper / wrong key).
 */
function decrypt(encryptedHex, ivHex, tagHex) {
  const key = loadKey();
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const encryptedBuf = Buffer.from(encryptedHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(encryptedBuf),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * Convenience: encrypt an object to a JSON-safe envelope.
 * @param {string} token
 * @returns {{ encrypted_token: string, encryption_iv: string, encryption_tag: string }}
 */
function encryptToken(token) {
  const { encrypted, iv, tag } = encrypt(token);
  return { encrypted_token: encrypted, encryption_iv: iv, encryption_tag: tag };
}

/**
 * Convenience: decrypt from a store row.
 * @param {{ encrypted_token: string, encryption_iv: string, encryption_tag: string }} row
 * @returns {string}
 */
function decryptToken(row) {
  return decrypt(row.encrypted_token, row.encryption_iv, row.encryption_tag);
}

module.exports = { encrypt, decrypt, encryptToken, decryptToken };
