import type { Classifier } from './classify.ts';
import { builtinsByKey, builtinsIn } from './functions.ts';
import { mayBeJavaClass } from './java.ts';
import { constructorMayTake, constructorRange, localName, PREDECLARED_URIS, typeKeyOf } from './navigate.ts';
import { isBuiltInType, schemaType } from './types.ts';
import type { Analysis, Occurrence, Problem } from './model.ts';

const FN = 'http://www.w3.org/2005/xpath-functions';
const LOCAL = 'http://www.w3.org/2005/xquery-local-functions';
const ERR = 'http://www.w3.org/2005/xqt-errors';

/** What the classifier has found out about the module besides the analysis. */
export type Facts = Pick<Classifier, 'prefixes' | 'schemas' | 'annotations' | 'library' | 'fieldsWithoutDefault' | 'invalidReferences' | 'invalidTargets'>;

/** The text of the allowed arities, as BaseX words it: `1`, `1 or 2`, `1-3`, `at least 2`; a negative arity is a minimum. */
export function arityText(arities: number[]): string {
  const sorted = [...new Set(arities)].sort((a, b) => a - b);
  if (sorted.length === 1 && sorted[0] < 0) return `at least ${-sorted[0]}`;
  if (sorted.length > 2 && sorted.at(-1)! - sorted[0] + 1 === sorted.length) return `${sorted[0]}-${sorted.at(-1)}`;
  return sorted.length > 1 ? `${sorted.slice(0, -1).join(', ')} or ${sorted.at(-1)}` : `${sorted[0]}`;
}

/** The problem of a call or reference of a function that is not there. */
export const unknownFunction = (o: Occurrence): Problem => ({ begin: o.begin, end: o.end, code: 'XPST0017', message: `Unknown function: ${o.name}.` });

/** The problem of a call or reference of a function that is there, but not with the number of arguments of the call; `arities` are those allowed. */
export function wrongArity(o: Occurrence, arities: number[]): Problem {
  const arity = o.arity ?? 0;
  const supplied = o.reference ? `Arity ${arity}` : `${arity} ${arity === 1 ? 'argument' : 'arguments'}`;
  return { begin: o.begin, end: o.end, code: 'XPST0017', message: `${o.name}: ${supplied} supplied, ${arityText(arities)} expected.` };
}

/** The problem of a type that is not known. */
export const unknownType = (o: Occurrence): Problem => ({ begin: o.begin, end: o.end, code: 'XPST0051', message: `Unknown type: ${o.name}.` });

/** The error of a cast to a type of XML Schema that is no target of casts. */
const invalidCast = (o: Occurrence, code: string): Problem => ({
  begin: o.begin, end: o.end, code, message: `${code === 'XQST0052' ? 'Type is not a simple type' : 'Invalid cast type'}: ${o.name}.`,
});

/** The problem of a variable that is not declared. */
export const undeclaredVariable = (o: Occurrence): Problem => ({ begin: o.begin, end: o.end, code: 'XPST0008', message: `Undeclared variable: $${o.name}.` });

/** The problem of a call or reference of a function that another module declares as private. */
export const privateFunction = (o: Occurrence): Problem => ({ begin: o.begin, end: o.end, code: 'XPST0017', message: `Function not visible: ${o.name}.` });

/** The problem of a variable that another module declares as private. */
export const privateVariable = (o: Occurrence): Problem => ({ begin: o.begin, end: o.end, code: 'XPST0008', message: `Variable $${o.name} is private.` });

/** The arities of the declared functions, from their numbers of required parameters up to their numbers of parameters. */
export const declaredArities = (functions: Occurrence[]): number[] =>
  functions.flatMap(d => Array.from({ length: d.arity! - d.required! + 1 }, (_, i) => d.required! + i));

/**
 * The static errors of a module that BaseX would raise before evaluating it, as far as they can be found from the module
 * alone: names that are not declared, a function that is not there or not with this number of arguments, a function that
 * is declared twice. What depends on other modules is left out, as it cannot be
 * told here: whatever has the namespace of an import. A syntax error stops BaseX before these, and so it does here.
 */
export function findProblems(analysis: Pick<Analysis, 'declarations' | 'occurrences' | 'names' | 'imports'>, facts: Facts): Problem[] {
  const { occurrences, names, imports } = analysis;
  const problems: Problem[] = [];
  // the modules of BaseX are known here; the namespaces of the other imports are for the language server to look at
  // a namespace that BaseX may take for the name of a Java class (`java.util.Random`, `http://lang.java/String`) has functions that are not known here;
  // not so the namespace of the module itself, nor one in which the module declares functions or types: BaseX looks at these first, and it is no class that was meant
  const own = facts.library ? analysis.declarations.find(d => d.kind === 'module')?.detail : undefined;
  const declaredUris = new Set(occurrences.filter(o => o.declaration && o.kind !== 'variable').map(o => names.namespace(o)));
  const mayBeJava = (uri: string) => uri !== own && !declaredUris.has(uri) && !PREDECLARED_URIS.has(uri) && mayBeJavaClass(uri);   // BaseX leaves its own namespaces to itself
  const importedUris = new Set(imports.map(i => i.namespace.text).filter(uri => !PREDECLARED_URIS.has(uri)));

  // XPST0081: a prefix that is not bound, neither by the prolog nor by an enclosing direct element
  const unbound = facts.prefixes.filter(p => !names.bound(p.prefix, p));
  for (const { begin, end, prefix } of unbound) problems.push({ begin, end, code: 'XPST0081', message: `Namespace prefix not declared: ${prefix}.` });
  const hasUnbound = (o: Occurrence) => unbound.some(u => o.begin <= u.begin && u.end <= o.end);   // reported already: no more errors for the name
  const unjudged = (o: Occurrence) => names.unknown(o);   // an element declares a namespace with a computed value: it is not known

  // XPST0008: a variable that is not declared in any scope that contains its use
  for (const o of occurrences) {
    if (o.kind !== 'variable' || o.declaration || o.target >= 0 || hasUnbound(o) || unjudged(o)) continue;
    const uri = names.namespace(o);
    if (uri !== undefined && (importedUris.has(uri) || uri === ERR)) continue;   // another module, or `$err:code` in a catch clause
    problems.push(undeclaredVariable(o));
  }

  // XPST0017: a function that is unknown, or not known with this number of arguments
  // the declarations of functions and types by expanded name, which has the kind: each call is looked up
  const declarations = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    if (!o.declaration || o.kind === 'variable') continue;
    const key = names.key(o), known = declarations.get(key);
    if (known) known.push(o); else declarations.set(key, [o]);
  }
  for (const o of occurrences) {
    if (o.kind !== 'function' || o.declaration || hasUnbound(o) || unjudged(o)) continue;
    const uri = names.namespace(o);
    if (uri !== undefined && (mayBeJava(uri) || importedUris.has(uri) || (PREDECLARED_URIS.has(uri) && uri !== LOCAL && builtinsIn(uri).length === 0))) continue;
    // an unprefixed name is looked up in no namespace first, and then in `fn`
    const keys = [names.key(o)];
    if (names.fallsBackToFn(o)) keys.push(`function {${FN}}${o.name}`);
    const arity = o.arity ?? 0;
    const own = keys.map(k => declarations.get(k) ?? []);
    const builtin = keys.map(k => builtinsByKey(k));
    const fits = (d: Occurrence) => arity >= d.required! && arity <= d.arity!;
    // the name may as well be that of the constructor function of a declared type, which exists beside the functions
    const typed = declarations.get(typeKeyOf(keys[0])) ?? [];
    const constructor = typed.some(constructorRange) ? [0, 1] : [];
    if (typed.some(t => constructorMayTake(t, arity)) || (o.keywords && constructor.length)) continue;
    if (o.keywords && (own.flat().length || builtin.flat().length)) continue;   // the arity does not say which parameters are supplied
    if (own[0].some(fits) || builtin.flat().some(b => arity >= b.required && (b.variadic || arity <= b.params.length))) continue;
    const arities = builtin.flat().length   // of the built-in functions, if there are some, as BaseX picks them over declared ones
      ? builtin.flat().flatMap(b => b.variadic ? [-b.required] : Array.from({ length: b.params.length - b.required + 1 }, (_, i) => b.required + i))
      : [...new Set([...constructor, ...declaredArities(own.flat())])].sort((a, b) => a - b);
    // no function of the name: it may be the constructor function of a type of an imported schema
    if (!arities.length && facts.schemas) continue;
    problems.push(arities.length ? wrongArity(o, arities) : unknownFunction(o));
  }

  // XPST0051: a type that is neither built in, nor declared here, nor (as far as can be told) in an imported module or schema
  for (const o of occurrences) {
    if (o.kind !== 'type' || o.declaration || hasUnbound(o) || unjudged(o) || facts.schemas) continue;
    if (facts.annotations.some(a => a.begin <= o.begin && o.end <= a.end)) continue;   // a type annotation: another error in BaseX, and a schema type that it cannot know
    const uri = names.namespace(o);
    if (uri !== undefined && (mayBeJava(uri) || importedUris.has(uri))) continue;   // as for functions
    if (declarations.has(names.key(o))) continue;
    // the target of a cast may be a list type, but not as a member of a choice; other types of XML Schema are known, but no target
    const target = o.cast && uri !== undefined ? schemaType(uri, localName(o.name)) : undefined;
    if (target && (o.cast === 'single' || target.item)) {
      if (target.cast) problems.push(invalidCast(o, target.cast));
      continue;
    }
    if (uri !== undefined && isBuiltInType(uri, localName(o.name))) continue;
    problems.push(unknownType(o));
  }

  // XQST0034: two declarations of a function with the same name, whose numbers of parameters overlap
  for (const same of declarations.values()) {
    if (same[0].kind !== 'function') continue;
    for (let i = 1; i < same.length; i++) {
      const d = same[i];
      if (same.slice(0, i).some(e => d.required! <= e.arity! && e.required! <= d.arity!)) {
        problems.push({ begin: d.begin, end: d.end, code: 'XQST0034', message: `Duplicate declaration of function ${d.name}.` });
      }
    }
  }

  // ... and the same for a function and the constructor function of a type, at the type, as BaseX has it. A record is one of the
  // functions above; a constructor that is only assumed, or whose parameters are not known, is not judged
  for (const [key, types] of declarations) {
    if (types[0].kind !== 'type') continue;
    const functions = declarations.get(`function ${key.slice('type '.length)}`) ?? [];
    for (const t of types) {
      const range = t.unknownArity || t.assumedConstructor ? undefined : constructorRange(t);
      if (range && functions.some(f => f.required! <= range[1] && range[0] <= f.arity!)) {
        problems.push({ begin: t.begin, end: t.end, code: 'XQST0034', message: `Duplicate declaration of function ${t.name}.` });
      }
    }
  }

  // XQST0148: a field of a record without a default value after one that has it (the implied function could not have the parameter)
  for (const f of facts.fieldsWithoutDefault) problems.push({ begin: f.begin, end: f.end, code: 'XQST0148', message: `Field must have a default value, as an earlier field has one: ${f.name}.` });

  // XPST0080: a map, an array, a node type or the like as an alternative of the target of a cast
  for (const t of facts.invalidTargets) problems.push({ begin: t.begin, end: t.end, code: 'XPST0080', message: `Invalid cast type: ${t.name}.` });

  // XQST0090: a character reference to a character that XML does not allow
  for (const r of facts.invalidReferences) problems.push({ begin: r.begin, end: r.end, code: 'XQST0090', message: `Invalid XML character: ${r.text}.` });

  return problems.sort((a, b) => a.begin - b.begin || a.end - b.end);
}
