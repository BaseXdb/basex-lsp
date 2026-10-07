import { showTooltip, type Tooltip } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { signatureHelpAt } from '@basex/core';
import { analysisField, analysisOf, tooLarge } from './analysis.ts';
import { signatureDom } from './dom.ts';
import { definitionIn } from './hover.ts';

/** The tooltip above the cursor while the arguments of a call are written: the signature, with the current parameter marked. */
export function signatureTooltip(state: EditorState): Tooltip | null {
  const { empty, head } = state.selection.main;
  const help = empty && !tooLarge(state) ? signatureHelpAt(state.doc.toString(), analysisOf(state), head, { wrap: true }) : undefined;
  if (!help) return null;
  return { pos: head, above: true, strictSide: true, arrow: false, create: view => ({ dom: signatureDom(help.label, help.documentation, help.parameters[help.active], definitionIn(view, help.definition)) }) };
}

export const signatureHelp = [analysisField, showTooltip.compute([analysisField, 'selection'], signatureTooltip)];
