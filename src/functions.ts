import { BUILTINS, DOC_BASE_URL, NAMESPACES, type Builtin } from './builtins.ts';
import type { Names, Occurrence } from './model.ts';

/** The built-in functions by namespace URI and local name, in the notation of `Names.key`. */
const byKey = new Map<string, Builtin[]>();
for (const b of BUILTINS) {
  const colon = b.name.indexOf(':'), key = `function {${NAMESPACES[b.name.slice(0, colon)]}}${b.name.slice(colon + 1)}`;
  const known = byKey.get(key);
  if (known) known.push(b); else byKey.set(key, [b]);
}

/** Whether `fn` has a function of a name, whatever its arity. */
export const hasFnFunction = (local: string): boolean => byKey.has(`function {${NAMESPACES.fn}}${local}`);

/**
 * The built-in function that a call refers to, by namespace and arity. Unprefixed names are in the `fn` namespace, and
 * BaseX binds the prefixes of its modules without a declaration, so these are tried for an unknown prefix.
 */
export function builtinFor(call: Occurrence, names: Names): Builtin | undefined {
  if (call.kind !== 'function' || call.name.startsWith('Q{') && names.namespace(call) === undefined) return undefined;
  let key = names.key(call);
  if (names.namespace(call) === undefined) {
    const colon = call.name.indexOf(':'), uri = colon < 0 ? (names.fallsBackToFn(call) ? NAMESPACES.fn : undefined) : NAMESPACES[call.name.slice(0, colon)];
    if (uri === undefined) return undefined;
    key = `function {${uri}}${call.name.slice(colon + 1)}`;
  }
  const candidates = byKey.get(key);
  const arity = call.arity ?? 0;
  return candidates?.find(b => arity >= b.required && (b.variadic || arity <= b.params.length)) ?? candidates?.[0];
}

/** The parameters as written in a signature. Optional ones are shown with a default `…`. */
const parametersText = (b: Builtin) => b.params.map(([name, type], i) =>
  b.variadic && i === b.params.length - 1 ? `$${name} as ${type} ...` : `$${name} as ${type}${i >= b.required ? ' := …' : ''}`);

/** The signature on one line, and the extent of each parameter in it. */
export function inlineSignature(b: Builtin): { label: string; parameters: [number, number][] } {
  const parameters: [number, number][] = [];
  let label = `${b.name}(`;
  parametersText(b).forEach((p, i) => { if (i) label += ', '; parameters.push([label.length, label.length + p.length]); label += p; });
  return { label: `${label}) as ${b.returns}`, parameters };
}

/** The signature of a function, on one line if it is short. */
export function signatureOf(b: Builtin): string {
  const params = parametersText(b);
  const result = ` as ${b.returns}`;
  const line = `${b.name}(${params.join(', ')})${result}`;
  return line.length <= 80 || params.length < 2 ? line : `${b.name}(\n  ${params.join(',\n  ')}\n)${result}`;
}

/** The URL of the documentation of a function, if it is documented. */
export const documentationOf = (b: Builtin): string | undefined => b.doc && `${DOC_BASE_URL}/${b.doc}`;

const byNamespace = new Map<string, Builtin[]>();
for (const b of BUILTINS) {
  const uri = NAMESPACES[b.name.slice(0, b.name.indexOf(':'))], known = byNamespace.get(uri);
  if (known) known.push(b); else byNamespace.set(uri, [b]);
}

/** The built-in functions of a namespace. */
export const builtinsIn = (uri: string): Builtin[] => byNamespace.get(uri) ?? [];
