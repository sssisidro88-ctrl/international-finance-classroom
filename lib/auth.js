'use strict';
const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** Store a salted scrypt hash; never store the plaintext password. */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64, SCRYPT).toString('hex');
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
    const expected = Buffer.from(parts[5], 'hex');
    const actual = crypto.scryptSync(String(password), parts[4], 64, { N, r, p, maxmem: SCRYPT.maxmem });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch (e) { return false; }
}

function randomFrom(alphabet, count) {
  let out = '';
  for (let i = 0; i < count; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

function shuffleChars(chars) {
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars;
}

// Exclude visually ambiguous characters (I/l/1, O/0) so students can type them reliably.
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const ALL = LOWER + UPPER + DIGITS;

function generatePassword(length = 12) {
  const chars = [randomFrom(LOWER, 1), randomFrom(UPPER, 1), randomFrom(DIGITS, 1)];
  chars.push(...randomFrom(ALL, length - 3).split(''));
  return shuffleChars(chars).join('');
}

function generateUsername(existing) {
  for (let tries = 0; tries < 1000; tries++) {
    const username = 'fin_' + randomFrom('abcdefghjkmnpqrstuvwxyz23456789', 6);
    if (!existing.has(username)) return username;
  }
  throw new Error('Could not allocate a unique username');
}

function generateAdminPassword() {
  return generatePassword(24);
}

module.exports = { hashPassword, verifyPassword, generatePassword, generateUsername, generateAdminPassword };
