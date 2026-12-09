import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config';

export interface SessionPayload {
  sub: string;
  githubId: string;
  username: string;
  iat: number;
  exp: number;
  jti: string;
}

const RUNTIME_SECRETS_FILE = path.resolve(__dirname, '../../.storage/.runtime-secrets.json');
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const ENCRYPTED_PREFIX = 'enc:v1:';

interface RuntimeSecrets {
  sessionSecret: string;
  tokenEncryptionKey: string;
}

let cachedSecrets: RuntimeSecrets | null = null;
const pendingOAuthStates = new Map<string, number>();

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64');
}

function loadOrGenerateRuntimeSecrets(): RuntimeSecrets {
  if (cachedSecrets) return cachedSecrets;

  const envSessionSecret = config.sessionSecret.trim();
  const envEncKey = config.tokenEncryptionKey.trim();

  if (envSessionSecret.length >= 32) {
    const derivedEnc = envEncKey
      ? crypto.createHash('sha256').update(envEncKey).digest('hex')
      : crypto.createHmac('sha256', envSessionSecret).update('gka-token-encryption-v1').digest('hex');
    cachedSecrets = {
      sessionSecret: envSessionSecret,
      tokenEncryptionKey: derivedEnc,
    };
    return cachedSecrets;
  }

  // Fallback for local / single-instance setups without SESSION_SECRET configured:
  // generate high-entropy secrets once and persist them in gitignored .storage with strict permissions.
  try {
    if (fs.existsSync(RUNTIME_SECRETS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(RUNTIME_SECRETS_FILE, 'utf8'));
      if (typeof parsed.sessionSecret === 'string' && typeof parsed.tokenEncryptionKey === 'string') {
        cachedSecrets = {
          sessionSecret: parsed.sessionSecret,
          tokenEncryptionKey: envEncKey
            ? crypto.createHash('sha256').update(envEncKey).digest('hex')
            : parsed.tokenEncryptionKey,
        };
        return cachedSecrets;
      }
    }
  } catch {
    // Regenerate below if unreadable
  }

  const generatedSessionSecret = crypto.randomBytes(48).toString('hex');
  const generatedEncKey = envEncKey
    ? crypto.createHash('sha256').update(envEncKey).digest('hex')
    : crypto.randomBytes(32).toString('hex');

  try {
    fs.mkdirSync(path.dirname(RUNTIME_SECRETS_FILE), { recursive: true });
    fs.writeFileSync(
      RUNTIME_SECRETS_FILE,
      JSON.stringify({ sessionSecret: generatedSessionSecret, tokenEncryptionKey: generatedEncKey }, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch (err: any) {
    console.warn('[Security] Could not persist runtime secrets file:', err.message);
  }

  if (config.nodeEnv === 'production') {
    console.warn(
      '[Security] SESSION_SECRET is not set in environment; generated instance-local secret in .storage/.runtime-secrets.json. Set a 32+ char SESSION_SECRET for multi-instance production deployments.'
    );
  }

  cachedSecrets = {
    sessionSecret: generatedSessionSecret,
    tokenEncryptionKey: generatedEncKey,
  };
  return cachedSecrets;
}

function getEncryptionKeyBuffer(): Buffer {
  const { tokenEncryptionKey } = loadOrGenerateRuntimeSecrets();
  return Buffer.from(tokenEncryptionKey, 'hex').subarray(0, 32);
}

/**
 * Create a signed HMAC-SHA256 session token (JWT format).
 */
export function signSessionToken(
  user: { id: string; githubId: string; username: string },
  ttlSeconds: number = 7 * 24 * 60 * 60
): string {
  const { sessionSecret } = loadOrGenerateRuntimeSecrets();
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: SessionPayload = {
    sub: user.id,
    githubId: user.githubId,
    username: user.username,
    iat: now,
    exp: now + ttlSeconds,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${encodedPayload}`;
  const signature = crypto.createHmac('sha256', sessionSecret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Verify a signed session token using timing-safe signature comparison.
 */
export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    if (header?.alg !== 'HS256' || header?.typ !== 'JWT') return null;

    const { sessionSecret } = loadOrGenerateRuntimeSecrets();
    const expectedSig = crypto.createHmac('sha256', sessionSecret).update(`${headerB64}.${payloadB64}`).digest();
    const providedSig = base64UrlDecode(sigB64);

    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= now) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Generate a single-use, HMAC-signed OAuth state token for CSRF protection.
 */
export function createOAuthState(): { state: string; nonce: string } {
  const { sessionSecret } = loadOrGenerateRuntimeSecrets();
  const now = Date.now();

  // Prune expired pending states
  for (const [k, expiresAt] of pendingOAuthStates.entries()) {
    if (expiresAt <= now) {
      pendingOAuthStates.delete(k);
    }
  }

  const nonce = crypto.randomBytes(24).toString('hex');
  const exp = now + OAUTH_STATE_TTL_MS;
  pendingOAuthStates.set(nonce, exp);

  const payload = base64UrlEncode(JSON.stringify({ nonce, exp, purpose: 'github_oauth' }));
  const sig = base64UrlEncode(crypto.createHmac('sha256', sessionSecret).update(payload).digest());
  return { state: `${payload}.${sig}`, nonce };
}

/**
 * Validate and consume a single-use OAuth state token.
 */
export function consumeOAuthState(state: string, cookieNonce?: string): boolean {
  if (!state || typeof state !== 'string') return false;
  const parts = state.split('.');
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  try {
    const { sessionSecret } = loadOrGenerateRuntimeSecrets();
    const expectedSig = crypto.createHmac('sha256', sessionSecret).update(payloadB64).digest();
    const providedSig = base64UrlDecode(sigB64);
    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
      return false;
    }

    const parsed = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
    if (parsed?.purpose !== 'github_oauth' || typeof parsed.nonce !== 'string' || typeof parsed.exp !== 'number') {
      return false;
    }
    if (parsed.exp <= Date.now()) {
      pendingOAuthStates.delete(parsed.nonce);
      return false;
    }

    // Require single-use nonce tracking on server and cookie match when cookie is present.
    const storedExp = pendingOAuthStates.get(parsed.nonce);
    if (!storedExp || storedExp <= Date.now()) {
      return false;
    }
    if (cookieNonce && cookieNonce !== parsed.nonce) {
      return false;
    }

    pendingOAuthStates.delete(parsed.nonce);
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypt sensitive strings (e.g., GitHub OAuth access tokens) with AES-256-GCM.
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  if (plaintext.startsWith(ENCRYPTED_PREFIX)) return plaintext;

  const key = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypt AES-256-GCM encrypted strings; transparently returns legacy plaintext values.
 */
export function decryptSecret(storedValue: string): string {
  if (!storedValue) return '';
  if (!storedValue.startsWith(ENCRYPTED_PREFIX)) {
    return storedValue;
  }

  const raw = storedValue.slice(ENCRYPTED_PREFIX.length);
  const parts = raw.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }

  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKeyBuffer();
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(dataB64, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Parse cookies from a raw Cookie header safely.
 */
export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}
