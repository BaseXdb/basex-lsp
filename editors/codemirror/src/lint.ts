import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import { importedProblems } from '@basex/core';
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
      message: `The document has ${length} characters, more than the ${state.facet(analysisLimit)} that are analyzed: no colours, marks or completion.`,
    }];
  }
  const analysis = analysisOf(state), { errors, warnings } = analysis;
  const problems = [...analysis.problems, ...importedProblems(analysis, modulesOf(state))];
  const range = (begin: number, end: number) => ({ from: Math.min(begin, length), to: Math.min(Math.max(end, begin + 1), length) });
  return [
    ...errors.map((e): Diagnostic => ({
      ...range(e.begin, e.end),
      severity: 'error',
      message: e.message,
      source: e.code ?? 'XPST0003',   // the static error: a syntax error
    })),
    ...problems.map((p): Diagnostic => ({ ...range(p.begin, p.end), severity: 'error', message: p.message, source: p.code })),
    ...warnings.map((w): Diagnostic => ({ ...range(w.begin, w.end), severity: w.severity, message: w.message, source: w.code })),
  ];
}

export const lint = [analysisField, modulesField, linter(view => diagnosticsOf(view.state), {
  delay: 0,
  needsRefresh: update => update.startState.field(modulesField) !== update.state.field(modulesField),
})];
