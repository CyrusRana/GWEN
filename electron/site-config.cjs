const builtinWebsites = Object.freeze([
  ['LeetCode', 'https://leetcode.com/'], ['LinkedIn', 'https://www.linkedin.com/'],
  ['Codolio', 'https://codolio.com/'], ['YouTube', 'https://www.youtube.com/'],
  ['GitHub', 'https://github.com/'], ['Outlook', 'https://outlook.office.com/mail/'],
  ['Email', 'https://outlook.office.com/mail/'], ['Gmail', 'https://mail.google.com/']
]);

function normalizeWebsites(value) {
  if (!Array.isArray(value) || value.length > 20) throw new Error('Add no more than 20 custom websites.');
  const names = new Set(builtinWebsites.map(([name]) => name.toLowerCase()));
  return value.map(item => {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(name) || names.has(name.toLowerCase())) throw new Error(`Website name “${name || '(empty)'}” is invalid or already used.`);
    const url = new URL(typeof item.url === 'string' ? item.url : '');
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) throw new Error(`Use HTTPS for ${name}; HTTP is allowed only for a local computer service.`);
    if (url.username || url.password || url.search || url.hash) throw new Error(`Website ${name} cannot include credentials, query parameters, or fragments.`);
    names.add(name.toLowerCase());
    return { name, url: url.toString() };
  });
}

function createSiteAllowlist(customWebsites = []) {
  return new Map([...builtinWebsites, ...customWebsites.map(site => [site.name, site.url])]);
}

module.exports = { builtinWebsites, normalizeWebsites, createSiteAllowlist };
