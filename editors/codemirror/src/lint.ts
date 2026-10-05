import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import { analysisField, analysisOf } from './analysis.ts';

/** The syntax errors. An ambiguity of the grammar is only an information: it is no reason to call the text wrong. */
export function diagnosticsOf(state: EditorState): Diagnostic[] {
  const length = state.doc.length;
  return analysisOf(state).errors.map((e): Diagnostic => ({
    from: Math.min(e.begin, length),
    to: Math.min(Math.max(e.end, e.begin + 1), length),
    severity: e.ambiguous ? 'info' : 'error',
    message: e.message,
    source: e.ambiguous ? 'ambiguous-input' : 'XPST0003',   // the static error: a syntax error
  }));
}

export const lint = [analysisField, linter(view => diagnosticsOf(view.state), { delay: 0 })];
