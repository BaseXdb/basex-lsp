import { BUILTINS, DOC_BASE_URL, NAMESPACES, type Builtin } from './builtins.ts';
import type { Declaration, Names, Occurrence } from './model.ts';
import { keyOf, localName, prefixOf } from './navigate.ts';

/** The built-in functions by namespace URI and local name, in the notation of `Names.key`. */
const byKey = new Map<string, Builtin[]>();
for (const b of BUILTINS) {
  const key = keyOf('function', NAMESPACES[prefixOf(b.name)!], localName(b.name));
  const known = byKey.get(key);
  if (known) known.push(b); else byKey.set(key, [b]);
}

/** The built-in functions that have a name, in the notation of `Names.key`, whatever their arity. */
export const builtinsByKey = (key: string): Builtin[] => byKey.get(key) ?? [];

/** Whether `fn` has a function of a name, whatever its arity. */
export const hasFnFunction = (local: string): boolean => byKey.has(`function {${NAMESPACES.fn}}${local}`);

/**
 * The built-in function that a call refers to, by namespace and arity. Unprefixed names are in the `fn` namespace, and
 * BaseX binds the prefixes of its modules without a declaration, so these are tried for an unknown prefix.
 */
export function builtinFor(call: Occurrence, names: Names): Builtin | undefined {
  if (call.kind !== 'function' || names.unknown(call) || call.name.startsWith('Q{') && names.namespace(call) === undefined) return undefined;
  let key = names.key(call);
  if (names.namespace(call) === undefined) {
    const prefix = prefixOf(call.name), uri = prefix === undefined ? (names.fallsBackToFn(call) ? NAMESPACES.fn : undefined) : NAMESPACES[prefix];
    if (uri === undefined) return undefined;
    key = keyOf('function', uri, localName(call.name));
  }
  const candidates = byKey.get(key);
  const arity = call.arity ?? 0;
  return candidates?.find(b => arity >= b.required && (b.variadic || arity <= b.params.length)) ?? candidates?.[0];
}

/** The parameters as written in a signature. Optional ones are shown with a default `…`. */
const parametersText = (b: Builtin) => b.params.map(([name, type], i) =>
  b.variadic && i === b.params.length - 1 ? `$${name} as ${type} ...` : `$${name} as ${type}${i >= b.required ? ' := …' : ''}`);

/** A signature as text, and the extent of each parameter in it. */
export interface Layout { label: string; parameters: [number, number][] }

/**
 * Lays out a signature: with one parameter per line from three parameters on, or if the line would be longer than 80 characters,
 * and on one line if `wrap` is false or there is less to show. `result` follows the parenthesis.
 */
export function layout(name: string, params: string[], result: string, wrap = true): Layout {
  const multiline = wrap && params.length >= 2 && (params.length >= 3 || `${name}(${params.join(', ')})${result}`.length > 80);
  const [open, separator, close] = multiline ? ['(\n  ', ',\n  ', '\n)'] : ['(', ', ', ')'];
  const parameters: [number, number][] = [];
  let label = name + open;
  params.forEach((p, i) => { if (i) label += separator; parameters.push([label.length, label.length + p.length]); label += p; });
  return { label: label + close + result, parameters };
}

/** The signature of a built-in function. */
export const signatureOf = (b: Builtin, wrap = true): Layout => layout(b.name, parametersText(b), ` as ${b.returns}`, wrap);

/** The signature of a declared function: its name as written, and its parameters and result type; for a type, that of its constructor function. */
export function declaredSignature(d: Declaration, wrap = true): Layout {
  if (d.kind === 'type') {
    return d.unknownFields ? layout(d.name, ['…'], ` as ${d.name}`, wrap) : layout(d.name, ['$value as xs:anyAtomicType? := .'], ` as ${d.name}?`, wrap);
  }
  const detail = d.detail ?? '', parameters = d.parameters ?? [];
  const close = parameters.length ? detail.indexOf(')', parameters[parameters.length - 1][1]) : detail.indexOf(')');
  return layout(d.name, parameters.map(([b, e]) => detail.slice(b, e)), close < 0 ? '' : detail.slice(close + 1), wrap);
}

/** The URL of the documentation of a function, if it is documented. */
export const documentationOf = (b: Builtin): string | undefined => b.doc ? `${DOC_BASE_URL}/${b.doc}` : b.name.startsWith('xs:') ? CONSTRUCTORS : undefined;

/** The constructor functions of the XSD types are not in the documentation of BaseX: the section of the specification. */
const CONSTRUCTORS = 'https://www.w3.org/TR/xpath-functions-31/#constructor-functions-for-xsd-types';

const byNamespace = new Map<string, Builtin[]>();
for (const b of BUILTINS) {
  const uri = NAMESPACES[prefixOf(b.name)!], known = byNamespace.get(uri);
  if (known) known.push(b); else byNamespace.set(uri, [b]);
}

/** The built-in functions of a namespace. */
export const builtinsIn = (uri: string): Builtin[] => byNamespace.get(uri) ?? [];
