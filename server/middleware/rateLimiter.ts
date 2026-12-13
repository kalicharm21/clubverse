import type {Request} from 'express';
import rateLimit from 'express-rate-limit';
import {env} from '../config/env.ts';

const isTestEnv = env.nodeEnv === 'test' || Boolean(process.env.VITEST);

function actorOrIpKey(req: Request): string {
  const userId = req.auth?.user?.id;
  const ip = req.ip || 'unknown';
  return userId ? `user:${userId}` : `ip:${ip}`;
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnv ? 1000 : 60,
  keyGenerator: (req) => `auth:${actorOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please try again shortly.',
    },
  },
});

export const mutationRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isTestEnv ? 1000 : 120,
  keyGenerator: (req) => `mut:${actorOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Rate limit exceeded. Slow down and retry.',
    },
  },
});

export const qrVerificationRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isTestEnv ? 1000 : 90,
  keyGenerator: (req) => `qr:${actorOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many ticket or attendance verification requests. Slow down and retry.',
    },
  },
});

export const invitationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTestEnv ? 1000 : 40,
  keyGenerator: (req) => `inv:${actorOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many invitation requests. Please try again later.',
    },
  },
});

export const exportRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: isTestEnv ? 1000 : 20,
  keyGenerator: (req) => `exp:${actorOrIpKey(req)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many export requests. Please wait a few minutes before retrying.',
    },
  },
});