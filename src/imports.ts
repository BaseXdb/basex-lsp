import type { Occurrence } from './classify.ts';
import { importFiles } from './modules.ts';
import { chooseFunction } from './navigate.ts';
import type { Analysis } from './tokenizer.ts';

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
