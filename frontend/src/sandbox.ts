/**
 * Every visitor gets a private copy of the demo, named in the URL (?demo=k3f9x2),
 * so judges trying the live link at the same time never reset each other.
 * ?demo=live opens the shared demo.
 */
function fresh() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => abc[n % abc.length]).join('');
}

function current(): string {
  const url = new URL(window.location.href);
  const value = url.searchParams.get('demo');
  if (value && /^[a-z0-9-]{3,32}$/.test(value)) return value;
  const id = fresh();
  url.searchParams.set('demo', id);
  window.history.replaceState(null, '', url);
  return id;
}

export const sandbox = current();

/** Link to a page of this same demo, e.g. linkTo('/b/B3'). */
export function linkTo(hashPath: string) {
  const url = new URL(window.location.href);
  url.hash = '#' + hashPath;
  return url.toString();
}

/** Starts a brand-new private demo. */
export function newSandbox() {
  const url = new URL(window.location.href);
  url.searchParams.set('demo', fresh());
  url.hash = '#/';
  window.location.assign(url);
}
