const MAX_LENGTH = 512;

/**
 * Accepts only same-origin relative paths ("/play/AB12?x=1"), so the login flow can never
 * be abused as an open redirect.
 */
export function sanitizeReturnTo(value: string | undefined | null): string {
  if (!value || value.length > MAX_LENGTH) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return '/';
  try {
    const url = new URL(value, 'http://placeholder.invalid');
    if (url.origin !== 'http://placeholder.invalid') return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
