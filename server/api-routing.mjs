export function apiRequestUrl(rawUrl) {
  const url = new URL(rawUrl, 'http://localhost');
  // Vercel verifies these access hints before invoking the function. They are
  // transport metadata, not application query parameters.
  for (const name of ['_vercel_share', 'x-vercel-protection-bypass', 'x-vercel-set-bypass-cookie']) url.searchParams.delete(name);
  const path = url.searchParams.get('__osudh_path');
  if (path === null) return `${url.pathname}${url.search}`;
  url.searchParams.delete('__osudh_path');
  // Invalid captures reach the normal JSON 404 handler, never the SPA.
  if (path.length > 512 || !/^[A-Za-z0-9_./-]*$/.test(path) || path.split('/').some(part => part === '.' || part === '..')) {
    return '/api/invalid-route';
  }
  return `/api/${path}${url.search}`;
}
