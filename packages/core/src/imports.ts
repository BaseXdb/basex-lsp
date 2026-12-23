// What the modules of the imports tell. The core reads no files: the host gives the modules of an import.
import type { Analysis, Import, Literal, Occurrence, Problem } from './model.ts';
import { callsConstructor, chooseFunction, constructorMayTake, constructorRange, constructorType, declarationOf, occurrenceAt, typeKeyOf } from './navigate.ts';
import { incompleteCallAt } from './help.ts';
import { declaredArities, privateFunction, privateVariable, undeclaredVariable, unknownFunction, unknownType, wrongArity } from './problems.ts';

/**
 * Gives the modules of the files of an import: none if no file is known, and `undefined` in the place of one that
 * cannot be read. A module has to include its analysis.
 */
export type ModulesOf<M> = (imported: Import) => (M | undefined)[];

/** The declaration in an imported module that a use refers to. */
export interface ImportedOccurrence<M> { module: M; occurrence: Occurrence }

const exported = new WeakMap<Analysis, Map<string, Occurrence[]>>();
const hidden = new WeakSet<Occurrence>();   // the declarations among them that are private

/**
 * What a module declares, functions and types, and variables of the prolog, by expanded name and kind. Private
 * declarations are included, as "go to definition" leads to them; they are marked in `hidden`.
 */
function exportsOf(analysis: Analysis): Map<string, Occurrence[]> {
  let found = exported.get(analysis);
  if (found) return found;
  exported.set(analysis, found = new Map());
  const privateNames = new Set(analysis.declarations.filter(d => d.private).map(d => d.nameEnd));   // a record names its type and function
  for (const o of analysis.occurrences) {
    if (!o.declaration || (o.kind === 'variable' && !(o.scopeBegin === 0 && o.scopeEnd === Infinity))) continue;
    if (privateNames.has(o.end)) hidden.add(o);
    const key = analysis.names.key(o), known = found.get(key);
    if (known) known.push(o); else found.set(key, [o]);
  }
  return found;
}

/** The types of the name of a function, whose constructor functions go by it: the public ones, unless asked for all. */
const typesNamed = (analyses: Iterable<Analysis>, functionKey: string, all = false) =>
  [...analyses].flatMap(a => exportsOf(a).get(typeKeyOf(functionKey)) ?? []).filter(t => all || !hidden.has(t));

/**
 * Looks for the declaration of a use, which has none in its own module, in the modules of its imports.
 * Names are compared by namespace URI and local name, so the prefixes of the two modules do not matter.
 * Overloads of a function in several modules are taken together.
 */
export function importedOccurrence<M extends { analysis: Analysis }>(use: Occurrence, analysis: Analysis, modulesOf: ModulesOf<M>): ImportedOccurrence<M> | undefined {
  const namespace = analysis.names.namespace(use);
  if (namespace === undefined) return undefined;
  const key = analysis.names.key(use);
  // the declarations in all modules of the namespace, as overloads of a function may be spread over several files
  const found: ImportedOccurrence<M>[] = [], modules: M[] = [], seen = new Set<Analysis>();
  for (const imported of analysis.imports) {
    if (imported.namespace.text !== namespace) continue;
    for (const module of modulesOf(imported)) {
      if (!module || seen.has(module.analysis)) continue;
      seen.add(module.analysis);
      modules.push(module);
      for (const occurrence of exportsOf(module.analysis).get(key) ?? []) found.push({ module, occurrence });
    }
  }
  // a public declaration is what BaseX takes; a private one is only led to if there is no other that fits
  const choose = (candidates: Occurrence[]) => use.kind === 'function' ? chooseFunction(use, candidates) : candidates[0];
  const all = found.map(f => f.occurrence), chosen = choose(all.filter(o => !hidden.has(o))) ?? choose(all);
  // a call that no function of the name fits may be that of a constructor function: it leads to the type
  if (use.kind === 'function' && (!chosen || callsConstructor(use, chosen, typesNamed(seen, key, hidden.has(chosen))))) {
    const types = modules.flatMap(module => (exportsOf(module.analysis).get(typeKeyOf(key)) ?? []).map(occurrence => ({ module, occurrence })));
    const fitting = types.filter(t => constructorMayTake(t.occurrence, use.arity!));
    return fitting.find(t => !hidden.has(t.occurrence)) ?? fitting[0];
  }
  return found.find(f => f.occurrence === chosen);
}

/**
 * The problems that only the modules of the imports can tell: a variable or function of an imported namespace that the
 * modules do not declare, or a function that they declare for another number of arguments. A namespace is judged only
 * if all files of its imports are found, and have no syntax errors: otherwise what is missing may be missing only here.
 */
export function importedProblems<M extends { analysis: Analysis }>(analysis: Analysis, modulesOf: ModulesOf<M>): Problem[] {
  if (analysis.errors.length) return [];
  const modules = new Map<string, M[] | null>();   // the modules of a namespace, or null if they cannot be judged
  for (const imported of analysis.imports) {
    const loaded = modulesOf(imported);
    const namespace = imported.namespace.text, known = modules.get(namespace);
    if (known === null || !loaded.length || !loaded.every(m => m && !m.analysis.errors.length)) modules.set(namespace, null);
    else modules.set(namespace, [...(known ?? []), ...loaded as M[]]);
  }

  const { names } = analysis, problems: Problem[] = [];
  for (const o of analysis.occurrences) {
    if (o.declaration || o.target >= 0) continue;
    const namespace = names.namespace(o), found = namespace === undefined ? undefined : modules.get(namespace);
    if (!found) continue;
    const key = names.key(o);
    const declared = found.flatMap(m => exportsOf(m.analysis).get(key) ?? []);
    const visible = declared.filter(d => !hidden.has(d));
    if (o.kind === 'variable') {
      if (!visible.length) problems.push((declared.length ? privateVariable : undeclaredVariable)(o));
      continue;
    }
    if (o.kind === 'type') {
      if (!visible.length) problems.push(unknownType(o));
      continue;
    }
    const arity = o.arity ?? 0;
    if (visible.some(d => arity >= d.required! && arity <= d.arity!) || (o.keywords && visible.length)) continue;
    // the constructor function of a type that the module declares takes at most one argument, and it exists beside the
    // functions of its name. That of a record is one of those; if its fields are not known here, any number may fit
    const open = [...typesNamed(found.map(m => m.analysis), key), ...typesNamed([analysis], key, true)];   // and those of the module itself, which may import its own namespace
    const constructor = open.some(constructorRange) ? [0, 1] : [];
    if (open.some(t => constructorMayTake(t, arity)) || (o.keywords && constructor.length)) continue;
    const arities = [...new Set([...constructor, ...declaredArities(visible)])].sort((a, b) => a - b);
    if (arities.length) problems.push(wrongArity(o, arities));
    else {   // there is none to see: is there one that is private?
      const secret = declared.length || found.some(m => exportsOf(m.analysis).get(typeKeyOf(key))?.some(t => hidden.has(t) && !t.noConstructor));
      problems.push((secret ? privateFunction : unknownFunction)(o));
    }
  }
  return problems;
}

/** The places of an import that lead to its module files: its location hints, or its namespace if it has none. */
export const sites = (imported: Import): Literal[] => imported.hints.length ? imported.hints : [imported.namespace];

/**
 * What "go to definition" at an offset leads to: a declaration of the module itself, a use that may be declared in an
 * imported module, or the module of an import (on its location hint, or on the namespace of an import without one;
 * `index` counts the sites of the import).
 */
export type DefinitionTarget =
  | { kind: 'local'; occurrence: Occurrence }
  | { kind: 'imported'; use: Occurrence }
  | { kind: 'module'; imported: Import; index: number };

/**
 * Where a use without a declaration of its own leads: a call of the constructor function of a type of the module to that
 * type, anything else to what the imports may declare.
 */
function elsewhere(analysis: Analysis, use: Occurrence): DefinitionTarget {
  const { occurrences, names } = analysis;
  const type = use.kind === 'function' ? constructorType(occurrences, names, use) : undefined;
  return type ? { kind: 'local', occurrence: type } : { kind: 'imported', use };
}

export function definitionTargetAt(text: string, analysis: Analysis, offset: number): DefinitionTarget | undefined {
  for (const imported of analysis.imports) {
    const index = sites(imported).findIndex(s => s.begin <= offset && offset <= s.end);
    if (index >= 0) return { kind: 'module', imported, index };
  }
  const { occurrences } = analysis;
  const i = occurrenceAt(occurrences, offset);
  if (i < 0) {   // a call that is being typed has no use yet
    const call = incompleteCallAt(text, analysis, offset);
    if (!call) return undefined;
    return call.declaration >= 0 ? { kind: 'local', occurrence: occurrences[call.declaration] } : elsewhere(analysis, call.use);
  }
  const declaration = declarationOf(occurrences, i);
  return declaration >= 0 ? { kind: 'local', occurrence: occurrences[declaration] } : elsewhere(analysis, occurrences[i]);
}
