// The modules of the imports, read from files: the lookup itself is in the core.
import { importedOccurrence, importedProblems as problemsOf, sites, type Analysis, type Import, type Occurrence, type Problem } from '@basex/core';
import { resolveSite } from './modules.ts';

/** The declaration in an imported module that a use refers to; `module` is what `load` returned for the file. */
export interface ImportedDeclaration<M> { uri: string; module: M; occurrence: Occurrence }

/**
 * The modules of the files of an import: of its location hints, or else the module in the repository. There is one entry
 * for each of these sites, `undefined` where there is no file, so that a namespace with a missing module is not judged.
 */
function modulesOf<M extends { analysis: Analysis }>(
  analysis: Analysis, documentUri: string, load: (fileUri: string) => M | undefined, repository?: string,
) {
  return (imported: Import) => sites(imported).map(site => {
    const uri = resolveSite(imported, site, documentUri, analysis.baseUri, repository), module = uri ? load(uri) : undefined;
    return uri && module ? { uri, module, analysis: module.analysis } : undefined;
  });
}

/** Looks for the declaration of a use, which has none in its own module, in the modules of its imports (see `importedOccurrence`). */
export function importedDeclaration<M extends { analysis: Analysis }>(
  use: Occurrence, analysis: Analysis, documentUri: string, load: (fileUri: string) => M | undefined, repository?: string,
): ImportedDeclaration<M> | undefined {
  const found = importedOccurrence(use, analysis, modulesOf(analysis, documentUri, load, repository));
  return found && { uri: found.module.uri, module: found.module.module, occurrence: found.occurrence };
}

/** The problems that only the modules of the imports can tell (see `importedProblems` of the core). */
export function importedProblems<M extends { analysis: Analysis }>(
  analysis: Analysis, documentUri: string, load: (fileUri: string) => M | undefined, repository?: string,
): Problem[] {
  return problemsOf(analysis, modulesOf(analysis, documentUri, load, repository));
}
