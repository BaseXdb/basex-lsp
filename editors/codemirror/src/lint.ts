import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import { analysisField, analysisLimit, analysisOf, tooLarge } from './analysis.ts';

/**
 * The syntax errors, and where there are none, the static errors that BaseX would report (undeclared variables, unknown functions,
 * and so on: the names of imported modules cannot be judged here, as no other file is read), and warnings for what may fail when the query is evaluated. An ambiguity of the grammar is only
 * a hint: it is no reason to call the text wrong.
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
  const { errors, problems, warnings } = analysisOf(state);
  const range = (begin: number, end: number) => ({ from: Math.min(begin, length), to: Math.min(Math.max(end, begin + 1), length) });
  return [
    ...errors.map((e): Diagnostic => ({
      ...range(e.begin, e.end),
      severity: e.ambiguous ? 'hint' : 'error',
      message: e.message,
      source: e.ambiguous ? 'ambiguous-input' : 'XPST0003',   // the static error: a syntax error
    })),
    ...problems.map((p): Diagnostic => ({ ...range(p.begin, p.end), severity: 'error', message: p.message, source: p.code })),
    ...warnings.map((w): Diagnostic => ({ ...range(w.begin, w.end), severity: w.severity, message: w.message, source: w.code })),
  ];
}

export const lint = [analysisField, linter(view => diagnosticsOf(view.state), { delay: 0 })];
