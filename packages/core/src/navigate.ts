import { NAMESPACES } from './builtins.ts';
import type { Declaration, ElementBinding, Names, Occurrence } from './model.ts';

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

/** The value of the character references in the content of a string literal: the predefined entities, and &#N; and &#xH;. */
export function decodeReferences(text: string): string {
  return text.replace(/&(?:(amp|lt|gt|quot|apos)|#(x[0-9A-Fa-f]+|[0-9]+));/g, (all, name: string | undefined, code: string | undefined) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]!;
    const point = code![0] === 'x' ? parseInt(code!.slice(1), 16) : parseInt(code!, 10);
    return point <= 0x10FFFF ? String.fromCodePoint(point) : all;
  });
}

/** The value of a namespace URI as written, in a literal or in a braced one: its character references are decoded, and its XML whitespace is collapsed and trimmed (not a no-break space). */
export const uriValue = (written: string): string => decodeReferences(written).replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '');

/** The local part of a name as written: `f` for `f`, `p:f`, `Q{uri}f` and `Q{uri}p:f`, where the prefix is ignored. */
export const localName = (name: string): string => {
  const rest = name.startsWith('Q{') ? name.slice(name.indexOf('}') + 1) : name;
  return rest.slice(rest.indexOf(':') + 1);
};

/** The prefix of a name as written, if it has one: not `f`, and not `Q{uri}f`. */
export const prefixOf = (name: string): string | undefined => {
  const colon = name.indexOf(':');
  return colon > 0 && !name.startsWith('Q{') ? name.slice(0, colon) : undefined;
};

/** Whether an annotation, as written, is `%private`: without a prefix, it is in the namespace of XQuery. */
export function isPrivate(annotation: string, names: Names, at: { begin: number; end: number }): boolean {
  if (localName(annotation) !== 'private') return false;
  if (annotation === 'private') return true;
  const name: Occurrence = { kind: 'function', name: annotation, begin: at.begin, end: at.end, declaration: false, target: -1, scopeBegin: 0, scopeEnd: Infinity };
  return names.namespace(name) === 'http://www.w3.org/2012/xquery';
}

/** The identity of a name, as `Names.key` has it: its kind, namespace URI (if it has one) and local name. */
export const keyOf = (kind: string, uri: string | undefined, local: string): string => `${kind} ${uri ? `{${uri}}` : ''}${local}`;

/**
 * Expands names with the prefixes declared in the module, and `defaults`, the default namespaces for unprefixed function
 * names, and for type names. An absent default function namespace means no namespace for declarations; calls would then
 * fall back to `fn`, which the module cannot declare. An unknown prefix stays part of the name. `elements` are the namespaces
 * that direct elements declare: for a name inside of such an element, they win over the prolog (the default one, with the empty
 * prefix, for type names).
 */
export function namesOf(declared: Declaration[], defaults: { function?: string; element?: string }, elements: ElementBinding[] = []): Names {
  const namespaces = new Map(PREDEFINED);
  for (const d of declared) if (d.detail !== undefined && (d.kind === 'namespace' || d.kind === 'module')) namespaces.set(d.name, d.detail);
  // the declarations of each prefix by position, with the one around each: elements nest, so the innermost around an extent is found
  // from the last one that begins before it, outwards
  const declaring = new Map<string, { list: ElementBinding[]; around: number[] }>();
  for (const b of [...elements].sort((x, y) => x.begin - y.begin || y.end - x.end)) {
    let group = declaring.get(b.prefix);
    if (!group) declaring.set(b.prefix, group = { list: [], around: [] });
    const open: number[] = [];   // the indices of the declarations that contain this one, innermost last
    for (let i = group.list.length - 1; i >= 0; i = group.around[i]) if (group.list[i].end >= b.end) { open.push(i); break; }
    group.around.push(open.length ? open[0] : -1);
    group.list.push(b);
  }
  /** The innermost direct element around an extent that declares the prefix (the empty one: the default namespace). */
  const bindingOf = (prefix: string, at: { begin: number; end: number }): ElementBinding | undefined => {
    const group = declaring.get(prefix);
    if (!group) return undefined;
    let lo = 0, hi = group.list.length - 1, i = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (group.list[mid].begin <= at.begin) { i = mid; lo = mid + 1; } else hi = mid - 1; }
    for (; i >= 0; i = group.around[i]) if (at.end <= group.list[i].end) return group.list[i];
    return undefined;
  };
  const expand = (o: Occurrence): { uri?: string; name: string; computed?: boolean } => {
    const { name } = o, prefix = prefixOf(name);
    if (name.startsWith('Q{')) { const end = name.indexOf('}'); return { uri: uriValue(name.slice(2, end)), name: localName(name) }; }
    if (prefix !== undefined) {
      const b = bindingOf(prefix, o);
      if (b) return b.computed ? { name: localName(name), computed: true } : { uri: b.uri, name: localName(name) };
      const uri = namespaces.get(prefix);
      return uri === undefined ? { name } : { uri, name: localName(name) };
    }
    if (o.kind === 'type') {   // the default namespace of an element is that of the type names inside of it
      const b = bindingOf('', o);
      if (b) return b.computed ? { name, computed: true } : { uri: b.uri, name };
    }
    // a type without a prefix is in the default element namespace, and in that of XML Schema if that is `##any`
    const element = defaults.element === '##any' ? XS : defaults.element;
    return { uri: o.kind === 'function' && !o.record ? defaults.function : o.kind === 'type' || o.record ? element : undefined, name };   // absent: none
  };
  return {
    bound: (prefix, at) => prefix === 'xmlns' || namespaces.has(prefix) || (at !== undefined && bindingOf(prefix, at) !== undefined),
    elementBound: (prefix, at) => bindingOf(prefix, at) !== undefined,
    namespace: o => expand(o).uri || undefined,
    unknown: o => !!expand(o).computed,
    fallsBackToFn: o => o.kind === 'function' && !o.name.startsWith('Q{') && !o.name.includes(':') && defaults.function === undefined,
    key: o => { const { uri, name, computed } = expand(o); return computed ? `${o.kind} ?${name}` : keyOf(o.kind, uri, name); },   // no name can start with `?`: that of an unknown namespace is no declaration's
  };
}

/** The function declaration that a call fits by its number of arguments; a lone function of the name is taken even if it does not fit. */
export function chooseFunction(call: Occurrence, candidates: Occurrence[]): Occurrence | undefined {
  const fits = (d: Occurrence) => call.arity! >= d.required! && call.arity! <= d.arity!;
  return candidates.find(d => d.arity === call.arity) ?? candidates.find(fits) ?? (candidates.length === 1 ? candidates[0] : undefined);
}

/**
 * The numbers of arguments of a constructor function that no function occurrence stands for: none or one for a type that
 * has one, any number for a record whose inherited fields are not known here, and none at all otherwise (a record whose
 * fields are known is a function of its own).
 */
export const constructorRange = (type: Occurrence): [number, number] | undefined =>
  type.unknownArity ? [0, Infinity] : type.recordType || type.noConstructor ? undefined : [0, 1];

/** Whether the constructor function of a type may take this number of arguments; the one of a record with known fields is a function of its own. */
export const constructorMayTake = (type: Occurrence, arity: number): boolean => {
  const range = constructorRange(type);
  return !!range && range[0] <= arity && arity <= range[1];
};

/** The key of the type whose constructor function goes by the name of a function with this key. */
export const typeKeyOf = (functionKey: string): string => `type ${functionKey.slice('function '.length)}`;

/** The type of the module whose constructor function a call may be, if there is one. */
export const constructorType = (occurrences: Occurrence[], names: Names, use: Occurrence): Occurrence | undefined =>
  occurrences.find(o => o.declaration && o.kind === 'type' && names.key(o) === typeKeyOf(names.key(use)) && constructorMayTake(o, use.arity!));

/**
 * Whether a call is that of a constructor function, which has no declaration to lead to, and not of the chosen function of
 * the name: that one does not fit, and a constructor of one of the types of the name may. A call that is being typed is
 * not judged.
 */
export const callsConstructor = (use: Occurrence, chosen: Occurrence, types: Occurrence[]): boolean =>
  !use.incomplete && !(use.arity! >= chosen.required! && use.arity! <= chosen.arity!) && types.some(t => constructorMayTake(t, use.arity!));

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

  // the variables of a name, swept in the order of the uses: the declarations that are visible at the current use, the innermost last
  const sweeps = new Map<string, { pending: number[]; next: number; visible: number[] }>();
  for (const use of occurrences) {
    if (use.declaration || names.unknown(use)) continue;   // an unknown namespace is that of no declaration
    const key = names.key(use), candidates = byName.get(key);
    if (!candidates) continue;
    switch (use.kind) {
      case 'variable': {   // the innermost scope wins, i.e. the one that started last (of those that started together, the last declared)
        let sweep = sweeps.get(key);
        if (!sweep) {   // scopes of a name nest or are apart: a global one is visible from the start, even where it is declared later
          const begin = (i: number) => occurrences[i].scopeBegin;
          sweeps.set(key, sweep = { pending: [...candidates].sort((a, b) => (begin(a) < begin(b) ? -1 : begin(a) > begin(b) ? 1 : 0) || a - b), next: 0, visible: [] });
        }
        const { pending, visible } = sweep;
        while (sweep.next < pending.length && occurrences[pending[sweep.next]].scopeBegin <= use.begin) visible.push(pending[sweep.next++]);
        while (visible.length && occurrences[visible[visible.length - 1]].scopeEnd <= use.begin) visible.pop();   // ended: and for good, as uses follow in order
        use.target = visible.length ? visible[visible.length - 1] : -1;
        break;
      }
      case 'function': {
        const chosen = chooseFunction(use, candidates.map(i => occurrences[i]));
        // implicit `fn` fallback only: an unprefixed call without a fitting function in no namespace calls the built-in of the name, if there is one; other names stay lenient
        const fallsBack = chosen && names.fallsBackToFn(use) && hasBuiltin(use.name) && !(use.arity! >= chosen.required! && use.arity! <= chosen.arity!);
        const constructs = chosen && callsConstructor(use, chosen, (byName.get(typeKeyOf(key)) ?? []).map(i => occurrences[i]));
        use.target = chosen && !fallsBack && !constructs ? occurrences.indexOf(chosen) : -1;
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
