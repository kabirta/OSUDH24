import {isIP} from 'node:net';

const loopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
const privateAddress = hostname => {
  if (isIP(hostname) !== 4) return false;
  const [first, second] = hostname.split('.').map(Number);
  return first === 10 || first === 192 && second === 168 || first === 172 && second >= 16 && second <= 31;
};

export function validateMobileConfig({mobileWebOrigin, mobileCorsOrigins = [], allowedDevHosts = [], production = false} = {}) {
  if (!Array.isArray(mobileCorsOrigins) || !Array.isArray(allowedDevHosts)) throw new Error('Mobile origins and development hosts must be lists.');
  const hosts = [...new Set(allowedDevHosts)];
  if (hosts.some(host => typeof host !== 'string' || !privateAddress(host))) throw new Error('DEV_API_HOSTS must contain exact private IPv4 addresses.');
  if (production && hosts.length) throw new Error('Development LAN hosts cannot be enabled in production.');
  function origin(value, label, {approval = false} = {}) {
    let url;
    try {url = new URL(value);}
    catch {throw new Error(`${label} must contain a valid origin.`);}
    if (typeof value !== 'string' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.hostname.includes('*')
      || !(url.protocol === 'https:' || !production && url.protocol === 'http:' && (loopback(url.hostname) || !approval && hosts.includes(url.hostname)))) {
      throw new Error(`${label} must contain an HTTPS origin, or an explicitly allowed development origin.`);
    }
    return url.origin;
  }
  return {
    mobileWebOrigin: mobileWebOrigin ? origin(mobileWebOrigin, 'MOBILE_WEB_ORIGIN', {approval: true}) : undefined,
    mobileCorsOrigins: [...new Set(mobileCorsOrigins.map(value => origin(value, 'MOBILE_CORS_ORIGINS')))],
    allowedDevHosts: hosts,
  };
}
