import { NAMESPACES } from './builtins.ts';
import type { Declaration, Names, Occurrence } from './model.ts';

const FN = 'http://www.w3.org/2005/xpath-functions';
const XS = 'http://www.w3.org/2001/XMLSchema';

/** The prefixes that BaseX binds without a declaration (`NSGlobal`): those of XQuery, and of its modules and the functions in them. */
const PREDEFINED: [string, string][] = [
  ...Object.entries(NAMESPACES),
  ['xml', 'http://www.w3.org/XML/1998/namespace'], ['xs', 'http://www.w3.org/2001/XMLSchema'],
  ['xsi', 'http://www.w3.org/2001/XMLSchema-instance'], ['fn', FN],
  ['local', 'http://www.w3.org/2005/xquery-local-functions'], ['math', 'http://www.w3.org/2005/xpath-functions/math'],
  ['map', 'http://www.w3.org/2005/xpath-functions/map'], ['array', 'http://www.w3.org/2005/xpath-functions/array'],
  ['err', 'http://www.w3.org/2005/xqt-errors'], ['xq', 'http://www.w3.org/2012/xquery'],
  ['output', 'http://www.w3.org/2010/xslt-xquery-serialization'], ['experr', 'http://expath.org/ns/error'],
  ['pkg', 'http://expath.org/ns/pkg'], ['basex', 'http://basex.org'], ['java', 'http://basex.org/modules/java'],
  ['perm', 'http://basex.org/modules/perm'], ['input', 'http://basex.org/modules/input'],
];

/** The namespace URIs that BaseX binds to prefixes without a declaration. */
export const PREDECLARED_URIS: ReadonlySet<string> = new Set(PREDEFINED.map(([, uri]) => uri));

/**
 * Expands names with the prefixes declared in the module, and `defaults`, the default namespaces for unprefixed function
 * names, and for type names. An absent default function namespace means no namespace for declarations; calls would then
 * fall back to `fn`, which the module cannot declare. An unknown prefix stays part of the name.
 */
export function namesOf(declared: Declaration[], defaults: { function?: string; element?: string }): Names {
  const namespaces = new Map(PREDEFINED);
  for (const d of declared) if (d.detail !== undefined && (d.kind === 'namespace' || d.kind === 'module')) namespaces.set(d.name, d.detail);
  const expand = (o: Occurrence): { uri?: string; name: string } => {
    const { name } = o, colon = name.indexOf(':');
    if (name.startsWith('Q{')) { const end = name.indexOf('}'); return { uri: name.slice(2, end), name: name.slice(end + 1) }; }
    if (colon >= 0) { const uri = namespaces.get(name.slice(0, colon)); return uri === undefined ? { name } : { uri, name: name.slice(colon + 1) }; }
    // a type without a prefix is in the default element namespace, and in that of XML Schema if that is `##any`
    const element = defaults.element === '##any' ? XS : defaults.element;
    return { uri: o.kind === 'function' ? defaults.function : o.kind === 'type' ? element : undefined, name };   // absent: none
  };
  return {
    bound: prefix => prefix === 'xmlns' || namespaces.has(prefix),
    namespace: o => expand(o).uri || undefined,
    fallsBackToFn: o => o.kind === 'function' && !o.name.startsWith('Q{') && !o.name.includes(':') && defaults.function === undefined,
    key: o => { const { uri, name } = expand(o); return `${o.kind} ${uri ? `{${uri}}` : ''}${name}`; },
  };
}

/** The function declaration that a call fits by its number of arguments; a lone function of the name is taken even if it does not fit. */
export function chooseFunction(call: Occurrence, candidates: Occurrence[]): Occurrence | undefined {
  const fits = (d: Occurrence) => call.arity! >= d.required! && call.arity! <= d.arity!;
  return candidates.find(d => d.arity === call.arity) ?? candidates.find(fits) ?? (candidates.length === 1 ? candidates[0] : undefined);
}

/**
 * Sets the `target` of each use to the index of its declaration; `occurrences` must be sorted by position. `hasBuiltin` tells
 * whether `fn` has a function of a name, which an unprefixed call falls back to if no function in no namespace fits its arity.
 */
export function resolve(occurrences: Occurrence[], names: Names, hasBuiltin: (local: string) => boolean): void {
  const byName = new Map<string, number[]>();   // the indices of the declarations of each name
  occurrences.forEach((o, i) => {
    if (!o.declaration) return;
    const key = names.key(o), known = byName.get(key);
    if (known) known.push(i); else byName.set(key, [i]);
  });

  for (const use of occurrences) {
    if (use.declaration) continue;
    const candidates = byName.get(names.key(use));
    if (!candidates) continue;
    switch (use.kind) {
      case 'variable': {   // the innermost scope wins, i.e. the one that started last
        let best = -1;
        for (const i of candidates) {
          const d = occurrences[i];
          if (d.scopeBegin <= use.begin && use.begin < d.scopeEnd && (best < 0 || d.scopeBegin >= occurrences[best].scopeBegin)) best = i;
        }
        use.target = best;
        break;
      }
      case 'function': {
        const chosen = chooseFunction(use, candidates.map(i => occurrences[i]));
        // implicit `fn` fallback only: an unprefixed call without a fitting function in no namespace calls the built-in of the name, if there is one; other names stay lenient
        const fallsBack = chosen && names.fallsBackToFn(use) && hasBuiltin(use.name) && !(use.arity! >= chosen.required! && use.arity! <= chosen.arity!);
        use.target = chosen && !fallsBack ? occurrences.indexOf(chosen) : -1;
        break;
      }
      default:
        use.target = candidates[0];
    }
  }
}

/** The index of the occurrence at an offset (its end included, so that a cursor behind a name counts), or -1. */
export function occurrenceAt(occurrences: Occurrence[], offset: number): number {
  let lo = 0, hi = occurrences.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (occurrences[mid].begin <= offset) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found >= 0 && offset <= occurrences[found].end ? found : -1;
}

/** The index of the declaration of the occurrence, or -1. */
export function declarationOf(occurrences: Occurrence[], index: number): number {
  return occurrences[index].declaration ? index : occurrences[index].target;
}

/** The indices of all uses of a declaration, and optionally the declaration itself, in text order. */
export function referencesOf(occurrences: Occurrence[], declaration: number, includeDeclaration: boolean): number[] {
  const result: number[] = [];
  occurrences.forEach((o, i) => { if (o.target === declaration || (includeDeclaration && i === declaration)) result.push(i); });
  return result;
}
