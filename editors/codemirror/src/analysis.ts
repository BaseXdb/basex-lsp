import { Facet, StateField, type EditorState, type Text } from '@codemirror/state';
import { analyze, maskedOf, type Analysis, defaultMaxAnalysisLength } from '@basex/core';

/** The longest document, in characters, that is analyzed by default: the analysis takes about 0.4 s for the 975,000 characters of the XQuery 3.1 grammar module, at each change. */
export const DEFAULT_LIMIT = defaultMaxAnalysisLength;

/** The length from which a document is not analyzed (set by `xquery()`). */
export const analysisLimit = Facet.define<number, number>({ combine: values => values.length ? Math.min(...values) : DEFAULT_LIMIT });

let last: { text: string; analysis: Analysis } | undefined;

/** The analysis of a text, the last one kept: the syntax tree (see `language.ts`) is made from the same analysis as the features use, not another one. */
export function analyzeText(text: string): Analysis {
  if (last?.text !== text) last = { text, analysis: analyze(text) };
  return last.analysis;
}

const skipped = new WeakSet<Analysis>();   // the analyses that are none, for a document that is too long
let nothing: Analysis | undefined;

/** The analysis of a document, or an empty one, which the features take for a text without anything to say, if it is longer than the limit. */
function analyzeDocument(doc: Text, limit: number): Analysis {
  if (doc.length <= limit) return analyzeText(doc.toString());
  nothing ??= analyze('');
  skipped.add(nothing);
  return nothing;
}

/** The analysis of the document, made again whenever the text changes: all features of the package share it. */
export const analysisField = StateField.define<Analysis>({
  create: state => analyzeDocument(state.doc, state.facet(analysisLimit)),
  update(value, tr) {
    // again when the text changes, and when a change of the limit (a new configuration, with or without a change of the text) turns a document
    // that was analyzed into one that is too long, or the other way round
    const limit = tr.state.facet(analysisLimit);
    return tr.docChanged || skipped.has(value) !== tr.newDoc.length > limit ? analyzeDocument(tr.newDoc, limit) : value;
  },
});

export const analysisOf = (state: EditorState): Analysis => state.field(analysisField);

/** Whether the document is longer than the limit, and so not analyzed: it has no colours, no marks, no completion. */
export const tooLarge = (state: EditorState): boolean => skipped.has(analysisOf(state));

/** The offset of a position that is given as a line (counted from 0) and a character. */
export const offsetAt = (doc: Text) => (line: number, character: number) => doc.line(line + 1).from + character;

/** The extents of what is not code: strings, comments, and the character data of direct constructors. */
export const maskedIn = (state: EditorState) => maskedOf(analysisOf(state));
