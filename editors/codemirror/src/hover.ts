import { hoverTooltip, type EditorView } from '@codemirror/view';
import { Facet, type EditorState } from '@codemirror/state';
import { hoverAt, signatureHelpAt, type Definition } from '@basex/core';
import { analysisField, analysisOf, tooLarge } from './analysis.ts';
import { signatureDom } from './dom.ts';
import { importedIn, modulesField, openDefinition } from './modules.ts';
import { reveal } from './navigation.ts';

/** The definition as the tooltip shows it: the line, for an import also the module, and a link that goes to the declaration. */
export function definitionIn(view: EditorView, definition?: Definition): { line: number; module?: string; select: () => void } | undefined {
  if (!definition) return undefined;
  return 'begin' in definition
    ? { line: view.state.doc.lineAt(definition.begin).number, select: () => reveal(view, definition.begin, definition.end) }
    : importedDefinition(view, definition);
}

function importedDefinition(view: EditorView, definition: Extract<Definition, { module: string }>) {
  const select = openDefinition(view, definition.use);
  return select && { line: definition.line, module: definition.module, select };
}

/** Whether the signature help is part of the language support: only then it makes the hover of the same signature superfluous. */
export const signatureHelpOn = Facet.define<boolean, boolean>({ combine: values => values.includes(true) });

/** The signature help at the cursor, while the arguments of a call are written. */
export function signatureHelpOf(state: EditorState) {
  const { empty, head } = state.selection.main;
  return empty && !tooLarge(state) ? signatureHelpAt(state.doc.toString(), analysisOf(state), head, { wrap: true, imported: importedIn(state) }) : undefined;
}

/**
 * What the hover shows at a position: the function call there, but not while the signature help shows the same signature (the cursor is
 * in the arguments of the call), as the hover would repeat it. Error marks have a tooltip of their own, which stays.
 */
export function hoverIn(state: EditorState, pos: number) {
  const found = hoverAt(analysisOf(state), pos, importedIn(state));
  return found && !(state.facet(signatureHelpOn) && signatureHelpOf(state)?.label === found.signature) ? found : undefined;
}

/** On a function call: its signature, and the link to the documentation of a built-in function. */
export const hover = [analysisField, modulesField, hoverTooltip((view, pos) => {
  const found = hoverIn(view.state, pos);
  return found ? { pos: found.begin, end: found.end, above: true, create: view => ({ dom: signatureDom(found.signature, found.documentation, undefined, definitionIn(view, found.definition)) }) } : null;
})];
