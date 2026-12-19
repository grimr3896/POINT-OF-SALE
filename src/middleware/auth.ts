import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getStore } from '../db/index.ts';
import type { Administrator } from '../types/pos.ts';
import { hashToken } from '../utils/security.ts';

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  const configured = (process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be configured in production to keep administrator sessions valid across serverless instances.');
  }
  return FALLBACK_SESSION_SECRET;
}

export const SESSION_COOKIE_NAME = 'galaxy_pos_session';

export interface AuthenticatedRequest extends Request {
  admin?: Administrator;
  sessionTokenHash?: string;
}

export function extractRawSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const parts = cookieHeader.split(';');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name === SESSION_COOKIE_NAME && value) {
        return decodeURIComponent(value);
      }
    }
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string, maxAgeMs: number): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  const directives = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    'HttpOnly',
  ];

  if (isHttps) {
    directives.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    directives.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', directives.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  const directives = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
  ];

  if (isHttps) {
    directives.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    directives.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', directives.join('; '));
}

export async function requireAdminAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  // CSRF guard on mutating requests authenticated via cookie
  const method = req.method.toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
    let originMatchesHost = false;
    if (origin && host) {
      try {
        originMatchesHost = new URL(origin).host === host;
      } catch {
        originMatchesHost = false;
      }
    }
    if (!hasBearer && !hasCustomHeader && !originMatchesHost) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
  }

  const rawToken = extractRawSessionToken(req);
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  try {
    const tokenHash = hashToken(rawToken, getSessionSecret());
    const store = getStore();
    const admin = await store.read(async (tx) => {
      const session = await tx.getSessionByTokenHash(tokenHash);
      if (!session) return null;
      const adm = await tx.getAdministratorById(session.administrator_id);
      if (!adm || !adm.active) return null;
      return adm;
    });

    if (!admin) {
      res.status(401).json({ error: 'Session expired or invalid.' });
      return;
    }

    req.admin = admin;
    req.sessionTokenHash = tokenHash;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(500).json({ error: 'Authentication check failed.' });
  }
}

export function requireAdminOnly(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!req.admin || req.admin.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  next();
}

interface RateBucket {
  attempts: number[];
  blockedUntil: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function loginRateLimiter(
  maxAttempts = 8,
  windowMs = 15 * 60 * 1000,
  blockMs = 15 * 60 * 1000,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip =
      (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
        .toString()
        .split(',')[0]
        .trim();
    const now = Date.now();
    const bucket = rateBuckets.get(ip) ?? { attempts: [], blockedUntil: 0 };

    if (bucket.blockedUntil > now) {
      const retrySec = Math.ceil((bucket.blockedUntil - now) / 1000);
      res.status(429).json({
        error: `Too many login attempts. Please try again in ${retrySec} seconds.`,
      });
      return;
    }

    bucket.attempts = bucket.attempts.filter((ts) => now - ts < windowMs);
    bucket.attempts.push(now);

    if (bucket.attempts.length > maxAttempts) {
      bucket.blockedUntil = now + blockMs;
      rateBuckets.set(ip, bucket);
      res.status(429).json({
        error: 'Too many login attempts. Please wait 15 minutes before trying again.',
      });
      return;
    }

    rateBuckets.set(ip, bucket);
    next();
  };
}
