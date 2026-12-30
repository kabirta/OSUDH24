import { isIP } from 'node:net';
import {validateMobileConfig} from './mobile-config.mjs';

export function deploymentOptions(env = process.env) {
  const vercel = env.VERCEL === '1';
  const production = vercel || env.NODE_ENV === 'production';
  const origins = new Set();
  for (const value of (env.APP_ORIGINS || '').split(',')) {
    if (!value.trim()) continue;
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('APP_ORIGINS must contain HTTPS origins without paths.');
    }
    origins.add(url.origin);
  }
  if (vercel) {
    for (const value of [env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
      if (!value) continue;
      const url = new URL(`https://${value}`);
      if (url.hostname.endsWith('.vercel.app') && !url.username && !url.password && url.pathname === '/') origins.add(url.origin);
    }
    if (!origins.size) throw new Error('The public application origin is not configured.');
  }
  const mobile = validateMobileConfig({
    mobileWebOrigin: env.MOBILE_WEB_ORIGIN,
    mobileCorsOrigins: (env.MOBILE_CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean),
    allowedDevHosts: (env.DEV_API_HOSTS || '').split(',').map(value => value.trim()).filter(Boolean),
    production,
  });
  const listenHost = env.DEV_API_BIND || '127.0.0.1';
  if (!['127.0.0.1', '0.0.0.0'].includes(listenHost) || production && env.DEV_API_BIND
    || listenHost === '0.0.0.0' && !mobile.allowedDevHosts.length) {
    throw new Error('DEV_API_BIND may enable 0.0.0.0 only with explicit development LAN hosts.');
  }
  return {
    databaseUrl: env.DATABASE_URL,
    allowedOrigins: [...origins],
    secureCookies: production,
    trustedClientIpHeader: vercel ? 'x-vercel-forwarded-for' : null,
    serveFrontend: !vercel,
    enforcePostgres: vercel,
    ...mobile,
    listenHost,
  };
}

export function clientAddress(req, trustedHeader) {
  if (trustedHeader) {
    const header = req.headers[trustedHeader.toLowerCase()];
    const candidate = typeof header === 'string' ? header.split(',')[0].trim() : '';
    if (isIP(candidate)) return candidate;
  }
  return req.socket?.remoteAddress || 'unknown';
}
