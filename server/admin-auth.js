import { createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const HASH_PATTERN = /^([a-f0-9]{32}):([a-f0-9]{128})$/i;
const MAX_PASSWORD_LENGTH = 1024;

export function readAdminConfig(env = process.env) {
  const email = typeof env.ADMIN_EMAIL === 'string' ? env.ADMIN_EMAIL.trim().toLowerCase() : '';
  const encoded = typeof env.ADMIN_PASSWORD_HASH === 'string' ? env.ADMIN_PASSWORD_HASH.trim() : '';
  const match = HASH_PATTERN.exec(encoded);
  if (!email || email.length > 254 || !match) return null;
  const [, salt, digest] = match;
  return { email, salt: salt.toLowerCase(), digest: Buffer.from(digest, 'hex') };
}

export async function verifyAdminCredentials(config, email, password) {
  if (!config || typeof email !== 'string' || typeof password !== 'string' ||
      !password || password.length > MAX_PASSWORD_LENGTH || email.length > 254) return false;
  const actual = await derive(password, config.salt, config.digest.length);
  return email.trim().toLowerCase() === config.email && timingSafeEqual(actual, config.digest);
}

// Bind lookup to the current admin identity and password hash. Changing the
// credential invalidates all previously issued cookies (including legacy ones).
export function digestAdminToken(config, token) {
  return createHmac('sha256', config.digest)
    .update('admin-session-v2\0').update(config.email).update('\0').update(config.salt)
    .update('\0').update(token).digest('hex');
}

export function parseAdminCookie(header) {
  if (typeof header !== 'string') return '';
  const entry = header.split(';').map(part => part.trim())
    .find(part => part.startsWith('inuguration_admin='));
  if (!entry) return '';
  try {
    const token = decodeURIComponent(entry.slice('inuguration_admin='.length));
    return /^[\w-]{43}$/.test(token) ? token : '';
  } catch {
    return '';
  }
}
