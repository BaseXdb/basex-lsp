import { foldService } from '@codemirror/language';
import { analysisField, analysisOf } from './analysis.ts';

/** Folding of the extents that span lines: the range from the end of the first line to the end of the last. */
export const folding = [analysisField, foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  const fold = analysisOf(state).folds.find(f => f.startLine === line.number - 1);
  return fold ? { from: line.to, to: state.doc.line(Math.min(fold.endLine + 1, state.doc.lines)).to } : null;
})];
