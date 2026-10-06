const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const URI = /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?[^#]*)?(?:#.*)?$/;
const ILLEGAL = /[\u0000- "<>\\^`{|}\u007F]/;   // characters that java.net.URI rejects

/** The path that BaseX makes of a namespace URI (`Strings.uri2path`): the host reversed, then the path, with periods as separators. */
function pathOf(uri: string): string {
  let path = uri;
  const match = ILLEGAL.test(uri) ? null : URI.exec(uri);   // a URI that Java cannot parse is taken as it is
  if (match) {
    const [, scheme, authority, rest] = match;
    if (scheme && authority === undefined && !rest.startsWith('/')) {   // opaque: `urn:a:b`
      path = `${scheme}/${uri.slice(scheme.length + 1).replace(/#.*$/, '').replace(/:/g, '/')}`;
    } else {
      let decoded = rest;
      try { decoded = decodeURIComponent(rest); } catch { /* as it is */ }
      path = (authority ?? '').split('.').filter(Boolean).reverse().map(c => `/${c}`).join('') + (decoded === '' ? '/' : decoded.replace(/\./g, '/'));
    }
  }
  return path.replace(/[^\w./-]+/g, '-').replace(/\/\/+/g, '/');
}

/**
 * Whether BaseX could take a function of a namespace for a Java function: it looks for a class of the name that it makes of the
 * URI, unless the URI starts with `java:`, which names the class. That works for every URI, as the host of `http://lang.java/String`
 * is reversed to a package: `java.lang.String`. As far as can be told without the class path, it is the case if that is a valid class
 * name: slashes and periods separate the packages, any character but a letter, digit or underscore has become a hyphen, and a hyphen is no
 * part of a package name. The last segment is the class, where hyphens only capitalize the letter that follows (`Strings.uriToClasspath`).
 */
export function mayBeJavaClass(uri: string): boolean {
  if (uri === '') return false;   // no namespace: no class
  if (uri.startsWith('java:')) return true;
  const segments = pathOf(uri).split(/[./]+/);
  if (segments[0] === '') segments.shift();   // a leading separator
  if (segments.at(-1) === '') segments[segments.length - 1] = 'index';   // a trailing one
  if (!segments.length) return false;
  const camelCase = segments.pop()!.replace(/-+(.?)/g, (_, c: string) => c.toUpperCase());
  return segments.every(s => IDENTIFIER.test(s)) && IDENTIFIER.test(camelCase);
}
