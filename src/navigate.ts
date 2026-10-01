import type { Declaration, Occurrence } from './classify.ts';

const FN = 'http://www.w3.org/2005/xpath-functions';

const PREDEFINED: [string, string][] = [
  ['xml', 'http://www.w3.org/XML/1998/namespace'], ['xs', 'http://www.w3.org/2001/XMLSchema'],
  ['xsi', 'http://www.w3.org/2001/XMLSchema-instance'], ['fn', FN],
  ['local', 'http://www.w3.org/2005/xquery-local-functions'], ['math', 'http://www.w3.org/2005/xpath-functions/math'],
  ['map', 'http://www.w3.org/2005/xpath-functions/map'], ['array', 'http://www.w3.org/2005/xpath-functions/array'],
  ['err', 'http://www.w3.org/2005/xqt-errors'],
];

/**
 * Sets the `target` of each use to the index of its declaration; `occurrences` must be sorted by position.
 * Names are compared as namespace URI and local name, with the prefixes declared in the module, and `defaults` the
 * default namespaces for unprefixed function names, and for type names. An absent default function namespace means no
 * namespace for declarations; calls would then fall back to `fn`, which the module cannot declare.
 */
export function resolve(occurrences: Occurrence[], declared: Declaration[], defaults: { function?: string; element?: string }): void {
  const namespaces = new Map(PREDEFINED);
  for (const d of declared) if (d.detail !== undefined && (d.kind === 'namespace' || d.kind === 'module')) namespaces.set(d.name, d.detail);
  const keyOf = (o: Occurrence) => {
    let { name } = o, uri: string | undefined;
    if (name.startsWith('Q{')) { const end = name.indexOf('}'); uri = name.slice(2, end); name = name.slice(end + 1); }
    else if (name.includes(':')) { uri = namespaces.get(name.slice(0, name.indexOf(':'))); if (uri !== undefined) name = name.slice(name.indexOf(':') + 1); }
    else uri = o.kind === 'function' ? defaults.function : o.kind === 'type' ? defaults.element : undefined;   // absent: no namespace
    return `${o.kind} ${uri ? `{${uri}}` : ''}${name}`;   // an unknown prefix stays part of the name
  };

  const byName = new Map<string, number[]>();   // the indices of the declarations of each name
  occurrences.forEach((o, i) => {
    if (!o.declaration) return;
    const key = keyOf(o), known = byName.get(key);
    if (known) known.push(i); else byName.set(key, [i]);
  });

  for (const use of occurrences) {
    if (use.declaration) continue;
    const candidates = byName.get(keyOf(use));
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
      case 'function': {   // by the number of arguments; a lone function of that name is taken even if it does not fit
        const fits = (i: number) => use.arity! >= occurrences[i].required! && use.arity! <= occurrences[i].arity!;
        use.target = candidates.find(i => occurrences[i].arity === use.arity) ?? candidates.find(fits) ?? (candidates.length === 1 ? candidates[0] : -1);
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
