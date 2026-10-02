import type { Declaration, Occurrence } from './classify.ts';

const FN = 'http://www.w3.org/2005/xpath-functions';

const PREDEFINED: [string, string][] = [
  ['xml', 'http://www.w3.org/XML/1998/namespace'], ['xs', 'http://www.w3.org/2001/XMLSchema'],
  ['xsi', 'http://www.w3.org/2001/XMLSchema-instance'], ['fn', FN],
  ['local', 'http://www.w3.org/2005/xquery-local-functions'], ['math', 'http://www.w3.org/2005/xpath-functions/math'],
  ['map', 'http://www.w3.org/2005/xpath-functions/map'], ['array', 'http://www.w3.org/2005/xpath-functions/array'],
  ['err', 'http://www.w3.org/2005/xqt-errors'],
];

/** How the names of a module are expanded into namespace URI and local name. */
export interface Names {
  /** The namespace URI of the name of an occurrence, if it has one. */
  namespace(o: Occurrence): string | undefined;
  /** The identity of the name of an occurrence: its kind, namespace URI and local name. */
  key(o: Occurrence): string;
}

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
    return { uri: o.kind === 'function' ? defaults.function : o.kind === 'type' ? defaults.element : undefined, name };   // absent: none
  };
  return {
    namespace: o => expand(o).uri || undefined,
    key: o => { const { uri, name } = expand(o); return `${o.kind} ${uri ? `{${uri}}` : ''}${name}`; },
  };
}

/** The function declaration that a call fits by its number of arguments; a lone function of the name is taken even if it does not fit. */
export function chooseFunction(call: Occurrence, candidates: Occurrence[]): Occurrence | undefined {
  const fits = (d: Occurrence) => call.arity! >= d.required! && call.arity! <= d.arity!;
  return candidates.find(d => d.arity === call.arity) ?? candidates.find(fits) ?? (candidates.length === 1 ? candidates[0] : undefined);
}

/** Sets the `target` of each use to the index of its declaration; `occurrences` must be sorted by position. */
export function resolve(occurrences: Occurrence[], names: Names): void {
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
        use.target = chosen ? occurrences.indexOf(chosen) : -1;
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
