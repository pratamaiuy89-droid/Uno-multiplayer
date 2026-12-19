// Origin allow-list with simple "*" subdomain wildcards (matches one or more labels).
const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
export function makeOriginMatcher(list) {
  const rules = list.map((a) => (a.includes('*')
    ? new RegExp('^' + a.split('*').map(esc).join('[a-z0-9-]+(?:\\.[a-z0-9-]+)*') + '$', 'i')
    : a.toLowerCase()));
  // No Origin header = non-browser client (curl, health checks): allowed, it cannot be abused cross-site.
  return (origin) => !origin || rules.some((r) => (typeof r === 'string' ? r === origin.toLowerCase() : r.test(origin)));
}

// Same-origin requests (the page was served by this very server, e.g. `npm start`) are always fine.
export function isSameHost(origin, hostHeader) {
  if (!origin || !hostHeader) return false;
  try { return new URL(origin).host.toLowerCase() === String(hostHeader).toLowerCase(); } catch { return false; }
}
