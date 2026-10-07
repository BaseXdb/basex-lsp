import { snippet, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import type { EditorState } from '@codemirror/state';
import { completionsAt, type Completion as Proposal } from '@basex/core';
import { analysisField, analysisOf, maskedIn, tooLarge } from './analysis.ts';
import { signatureDom } from './dom.ts';

/** A call with a placeholder for each required parameter, as a snippet; undefined if the names cannot be a template. */
function callTemplate(proposal: Proposal): string | undefined {
  const { insert, parameters } = proposal;
  if (!parameters || [insert, ...parameters].some(name => /[{}]/.test(name))) return undefined;   // `{}` delimit the fields
  return `${insert}(${parameters.length ? parameters.map((p, i) => '${' + (i + 1) + ':$' + p + '}').join(', ') : '${}'})`;
}

function toCompletion(proposal: Proposal, state: EditorState): Completion {
  const template = callTemplate(proposal);
  const { signature, documentation, definition } = proposal;
  const line = definition && state.doc.lineAt(definition.begin).number;   // the completion list has no link: the popup closes first
  return {
    label: proposal.label,
    type: proposal.kind,
    boost: 4 - Number(proposal.sort),   // variables, then functions of the module, built-ins, keywords
    ...(template ? { apply: snippet(template) } : {}),
    ...(signature ? { info: () => signatureDom(signature, documentation, undefined, line ? { line } : undefined) } : {}),
  };
}

/** The proposals at the cursor: variables in scope, functions, and keywords. */
export function completionSource(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  if (tooLarge(state)) return null;
  const found = completionsAt(state.doc.toString(), analysisOf(state), maskedIn(state), pos);
  // nothing is typed yet: only on request, except for the names of elements and attributes, which a `/`, `@`, `<` or a space in a start tag asks for
  const names = !!found && found.items.length > 0 && found.items.every(item => item.kind === 'class' || item.kind === 'property');
  if (!found || (!context.explicit && found.begin === pos && !names)) return null;
  return { from: found.begin, options: found.items.map(item => toCompletion(item, state)), validFor: /^[\p{L}\p{N}_.\-:$]*$/u };
}

export const completion = [analysisField];
