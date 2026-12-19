/**
 * Reads `#token=…` from the address and removes the fragment from it, in that order, before
 * anything else happens: the token never reaches a server request, a `Referer` or the history.
 * Returns it without keeping a copy; the caller passes it to the API and drops it.
 */
export function takeFragmentToken(document: Document): string | null {
  const view = document.defaultView;
  if (!view) {
    return null;
  }
  const { pathname, search, hash } = view.location;
  const token = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash).get('token');
  if (hash) {
    view.history.replaceState(view.history.state, '', pathname + search);
  }
  return token !== null && token.trim() !== '' ? token.trim() : null;
}
