import { hoverTooltip } from '@codemirror/view';
import { hoverAt } from '@basex/core';
import { analysisField, analysisOf } from './analysis.ts';
import { signatureDom } from './dom.ts';

/** On a function call: its signature, and the link to the documentation of a built-in function. */
export const hover = [analysisField, hoverTooltip((view, pos) => {
  const found = hoverAt(analysisOf(view.state), pos);
  return found ? { pos: found.begin, end: found.end, above: true, create: () => ({ dom: signatureDom(found.signature, found.documentation) }) } : null;
})];
