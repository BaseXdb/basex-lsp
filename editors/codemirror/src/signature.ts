import { showTooltip, type Tooltip } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { analysisField } from './analysis.ts';
import { signatureDom } from './dom.ts';
import { modulesField } from './modules.ts';
import { definitionIn, signatureHelpOf, signatureHelpOn } from './hover.ts';

/** The tooltip above the cursor while the arguments of a call are written: the signature, with the current parameter marked. */
export function signatureTooltip(state: EditorState): Tooltip | null {
  const help = signatureHelpOf(state);
  if (!help) return null;
  const { head } = state.selection.main;
  return { pos: head, above: true, strictSide: true, arrow: false, create: view => ({ dom: signatureDom(help.label, help.documentation, help.parameters[help.active], definitionIn(view, help.definition)) }) };
}

export const signatureHelp = [analysisField, modulesField, signatureHelpOn.of(true), showTooltip.compute([analysisField, modulesField, 'selection'], signatureTooltip)];
