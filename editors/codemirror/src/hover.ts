import { hoverTooltip, type EditorView } from '@codemirror/view';
import { hoverAt, type Definition } from '@basex/core';
import { analysisField, analysisOf } from './analysis.ts';
import { signatureDom } from './dom.ts';
import { reveal } from './navigation.ts';

/** The definition as the tooltip shows it: the line, and a link that selects the declaration; only a function of the document has one. */
export function definitionIn(view: EditorView, definition?: Definition): { line: number; select: () => void } | undefined {
  return definition && 'begin' in definition
    ? { line: view.state.doc.lineAt(definition.begin).number, select: () => reveal(view, definition.begin, definition.end) } : undefined;
}

/** On a function call: its signature, and the link to the documentation of a built-in function. */
export const hover = [analysisField, hoverTooltip((view, pos) => {
  const found = hoverAt(analysisOf(view.state), pos);
  return found ? { pos: found.begin, end: found.end, above: true, create: view => ({ dom: signatureDom(found.signature, found.documentation, undefined, definitionIn(view, found.definition)) }) } : null;
})];
