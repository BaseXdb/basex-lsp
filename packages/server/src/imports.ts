import { chooseFunction, declaredArities, undeclaredVariable, unknownFunction, unknownType, wrongArity, type Analysis, type Occurrence, type Problem } from '@basex/core';
import { importFiles } from './modules.ts';

/** The declaration in an imported module that a use refers to; `module` is what `load` returned for the file. */
export interface ImportedDeclaration<M> { uri: string; module: M; occurrence: Occurrence }

/**
 * Looks for the declaration of a use, which has none in its own module, in the modules of its imports: the files of the location hints, or else the module in the repository.
 * Names are compared by namespace URI and local name, so the prefixes of the two modules do not matter. `load` gives
 * the module of a file, which has to include its analysis. Overloads of a function in several modules are taken together.
 */
export function importedDeclaration<M extends { analysis: Analysis }>(
  use: Occurrence, analysis: Analysis, documentUri: string, load: (fileUri: string) => M | undefined, repository?: string,
): ImportedDeclaration<M> | undefined {
  const namespace = analysis.names.namespace(use);
  if (namespace === undefined) return undefined;
  const key = analysis.names.key(use);
  // the declarations in all modules of the namespace, as overloads of a function may be spread over several files
  const found: ImportedDeclaration<M>[] = [], seen = new Set<string>();
  for (const imported of analysis.imports) {
    if (imported.namespace.text !== namespace) continue;
    for (const uri of importFiles(imported, documentUri, analysis.baseUri, repository)) {   // by location hints, or in the repository
      if (seen.has(uri)) continue;
      seen.add(uri);
      const module = load(uri);
      if (!module) continue;
      const { names, occurrences } = module.analysis;
      // only what the module declares for others: functions and types, and variables of the prolog
      for (const occurrence of occurrences) {
        if (occurrence.declaration && occurrence.kind === use.kind && names.key(occurrence) === key
          && (occurrence.kind !== 'variable' || (occurrence.scopeBegin === 0 && occurrence.scopeEnd === Infinity))) {
          found.push({ uri, module, occurrence });
        }
      }
    }
  }
  const chosen = use.kind === 'function' ? chooseFunction(use, found.map(f => f.occurrence)) : found[0]?.occurrence;
  return found.find(f => f.occurrence === chosen);
}

/**
 * The problems that only the modules of the imports can tell: a variable or function of an imported namespace that the
 * modules do not declare, or a function that they declare for another number of arguments. A namespace is judged only
 * if all files of its imports are found, and have no syntax errors: otherwise what is missing may be missing only here.
 */
export function importedProblems<M extends { analysis: Analysis }>(
  analysis: Analysis, documentUri: string, load: (fileUri: string) => M | undefined, repository?: string,
): Problem[] {
  if (analysis.errors.length) return [];
  const modules = new Map<string, M[] | null>();   // the modules of a namespace, or null if they cannot be judged
  for (const imported of analysis.imports) {
    const files = importFiles(imported, documentUri, analysis.baseUri, repository);
    const loaded = files.map(load);
    const namespace = imported.namespace.text, known = modules.get(namespace);
    if (known === null || !files.length || !loaded.every(m => m && !m.analysis.errors.length)) modules.set(namespace, null);
    else modules.set(namespace, [...(known ?? []), ...loaded as M[]]);
  }

  const { names } = analysis, problems: Problem[] = [];
  for (const o of analysis.occurrences) {
    if (o.declaration || o.target >= 0) continue;
    const namespace = names.namespace(o), found = namespace === undefined ? undefined : modules.get(namespace);
    if (!found) continue;
    const key = names.key(o);
    const declared = found.flatMap(m => m.analysis.occurrences.filter(d => d.declaration && d.kind === o.kind && m.analysis.names.key(d) === key));
    if (o.kind === 'variable') {
      if (!declared.some(d => d.scopeBegin === 0 && d.scopeEnd === Infinity)) problems.push(undeclaredVariable(o));
      continue;
    }
    if (o.kind === 'type') {
      if (!declared.length) problems.push(unknownType(o));
      continue;
    }
    const arity = o.arity ?? 0;
    if (declared.some(d => arity >= d.required! && arity <= d.arity!) || (o.keywords && declared.length)) continue;
    // the constructor function of a type that the module declares
    if (found.some(m => m.analysis.occurrences.some(d => d.declaration && d.kind === 'type' && m.analysis.names.key(d) === `type ${key.slice('function '.length)}`))) continue;
    problems.push(declared.length ? wrongArity(o, declaredArities(declared)) : unknownFunction(o));
  }
  return problems;
}
