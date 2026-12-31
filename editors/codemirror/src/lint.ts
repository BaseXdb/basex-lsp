import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import { diagnosticsOf as diagnosticsIn, importedProblems, tooLongMessage } from '@basex/core';
import { analysisField, analysisLimit, analysisOf, tooLarge } from './analysis.ts';
import { modulesField, modulesOf } from './modules.ts';

/**
 * The syntax errors, and where there are none, the static errors that BaseX would report (undeclared variables, unknown functions,
 * and so on: the names of imported modules are judged only where the host gives the modules), and warnings for what may fail when the query is evaluated.
 */
export function diagnosticsOf(state: EditorState): Diagnostic[] {
  const length = state.doc.length;
  // a document that is too long is not analyzed: that is said, as nothing at all would be taken for a text without problems
  if (tooLarge(state)) {
    return [{
      from: 0, to: Math.min(length, 1), severity: 'info', source: 'size',
      message: tooLongMessage(length, state.facet(analysisLimit)),
    }];
  }
  const analysis = analysisOf(state);
  // `source` is what the tooltip names the diagnostic by: the code
  return diagnosticsIn(analysis, importedProblems(analysis, modulesOf(state))).map(({ begin, end, severity, message, code }): Diagnostic =>
    ({ from: Math.min(begin, length), to: Math.min(Math.max(end, begin + 1), length), severity, message, source: code }));
}

export const lint = [analysisField, modulesField, linter(view => diagnosticsOf(view.state), {
  delay: 0,
  needsRefresh: update => update.startState.field(modulesField) !== update.state.field(modulesField),
})];
