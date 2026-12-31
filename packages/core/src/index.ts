// The public API of the core: what the language server and the editor packages use. Everything else is internal.

export { analyze, tokenize, tokenSpans } from './analysis.ts';
export type { Span } from './analysis.ts';

export { tokenTypes } from './model.ts';
export type {
  Analysis, Declaration, DeclarationKind, Fold, FoldingRange, Hint, Import, Literal, Names, Occurrence, ParseError, Problem, TagPair, Token, TokenType, Warning,
} from './model.ts';

export { chooseFunction, declarationOf, occurrenceAt, referencesOf } from './navigate.ts';

export { callsAt, maskedOf } from './calls.ts';
export type { Call } from './calls.ts';

export { completionsAt } from './completion.ts';
export { renameAt, renameTarget } from './rename.ts';
export { matchingTagsAt } from './tags.ts';
export { uriToPath } from './uri.ts';
export type { Completion, Completions } from './completion.ts';
export { snippetOf } from './snippet.ts';

export { definitionTargetAt, importedOccurrence, importedProblems, sites } from './imports.ts';
export type { DefinitionTarget, ImportedOccurrence, ModulesOf } from './imports.ts';

export { declarationAtName, hoverAt, signatureHelpAt } from './help.ts';
export type { Definition, Hover, Imported, SignatureHelp } from './help.ts';

export { declaredArities, undeclaredVariable, unknownFunction, unknownType, wrongArity } from './problems.ts';

export { builtinFor, builtinsIn, declaredSignature, documentationOf, hasFnFunction, layout, signatureOf } from './functions.ts';
export type { Layout } from './functions.ts';
export type { Builtin } from './builtins.ts';
export { incompleteCallAt, type IncompleteCall } from './help.ts';

export {
  cannotRename, defaultMaxAnalysisLength, definitionText, diagnosticsOf, highlightsAt, outlineOf, semanticData, signatureMarkdown, signatureNote,
  tooLongMessage, usesAt,
} from './present.ts';
export type { Diagnostic } from './present.ts';
