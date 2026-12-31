/**
 * What the editors show of an analysis, as far as it does not depend on an editor: the language server and the editor
 * packages only turn this into their own types, so that they agree on what is shown.
 */

import type { Definition } from './help.ts';
import { matchingTagsAt } from './tags.ts';
import { tokenTypes, type Analysis, type Declaration, type Occurrence, type Problem, type Token } from './model.ts';
import { declarationOf, occurrenceAt, referencesOf } from './navigate.ts';

/** The longest document, in characters, that is analyzed, where the host sets no other limit. */
export const defaultMaxAnalysisLength = 1_000_000;

/** What is said of a longer one, as no marks at all would be taken for a text without problems; `setting` names where the limit is set. */
export const tooLongMessage = (length: number, limit: number, setting?: string) =>
  `The document has ${length} characters, more than the ${limit} that are analyzed${setting ? ` (the setting ${setting})` : ''}: no colours, marks or completion.`;

/** An error, warning or hint to mark in the text; `code` is the error code of XQuery, or the name of a warning. */
export interface Diagnostic { begin: number; end: number; code: string; message: string; severity: 'error' | 'warning' | 'hint'; unnecessary?: boolean }

/** All that is marked in a document, in the order of the errors, the static errors (of the imported names, `imported`, as well) and the warnings. */
export const diagnosticsOf = ({ errors, problems, warnings }: Analysis, imported: Problem[] = []): Diagnostic[] => [
  ...errors.map((e): Diagnostic => ({ begin: e.begin, end: e.end, code: e.code ?? 'XPST0003', message: e.message, severity: 'error' })),
  ...[...problems, ...imported].map((p): Diagnostic => ({ ...p, severity: 'error' })),
  ...warnings,
];

/** The declarations of the prolog that the text writes, for an outline. */
export const outlineOf = ({ declarations }: Analysis): Declaration[] => declarations.filter(d => !d.implicit);

/** The declaration of the name at an offset and all its uses, in text order; empty where there is no name that is declared in the document. */
export function usesAt({ occurrences }: Analysis, offset: number, includeDeclaration = true): Occurrence[] {
  const at = occurrenceAt(occurrences, offset);
  const declaration = at < 0 ? -1 : declarationOf(occurrences, at);
  return declaration < 0 ? [] : referencesOf(occurrences, declaration, includeDeclaration).map(i => occurrences[i]);
}

/** What is marked with the cursor at an offset: the uses of the name there, or else the two names of the tags of an element. */
export function highlightsAt(analysis: Analysis, offset: number): [number, number][] {
  const uses = usesAt(analysis, offset);
  return uses.length ? uses.map(u => [u.begin, u.end]) : matchingTagsAt(analysis, offset);
}

/** The semantic tokens as LSP and Monaco take them: five numbers each, the position relative to the token before. */
export function semanticData(tokens: Token[]): number[] {
  const data: number[] = [];
  let line = 0, start = 0;
  for (const t of tokens) {
    data.push(t.line - line, t.line === line ? t.start - start : t.start, t.length, tokenTypes.indexOf(t.type), 0);
    line = t.line;
    start = t.start;
  }
  return data;
}

/** Where a function is defined: the line, counted from 1, and for an import also the module. */
export const definitionText = (line: number, module?: string) => `Definition: ${module ? `${module}, ` : ''}line ${line}`;

/**
 * The Markdown note below a signature: the link to the documentation of a built-in function, or in its place where a
 * declared one is defined. `lineOf` is the line of an offset of the document, counted from 1.
 */
export const signatureNote = (lineOf: (offset: number) => number, documentation?: string, definition?: Definition): string | undefined =>
  documentation ? `[Documentation](${documentation})`
    : !definition ? undefined
      : 'begin' in definition ? definitionText(lineOf(definition.begin)) : definitionText(definition.line, definition.module);

/** A signature with its note, as Markdown. */
export const signatureMarkdown = (signature: string, note?: string) => ['```xquery', signature, '```', ...(note ? [note] : [])].join('\n');

/** Why a rename is refused where there is nothing to rename. */
export const cannotRename = 'Only variables, functions and types that this module declares can be renamed.';
