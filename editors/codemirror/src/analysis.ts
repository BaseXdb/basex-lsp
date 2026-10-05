import { StateField, type EditorState, type Text } from '@codemirror/state';
import { analyze, maskedOf, type Analysis } from '@basex/core';

/** The analysis of the document, made again whenever the text changes: all features of the package share it. */
export const analysisField = StateField.define<Analysis>({
  create: state => analyze(state.doc.toString()),
  update: (value, tr) => tr.docChanged ? analyze(tr.newDoc.toString()) : value,
});

export const analysisOf = (state: EditorState): Analysis => state.field(analysisField);

/** The offset of a position that is given as a line (counted from 0) and a character. */
export const offsetAt = (doc: Text) => (line: number, character: number) => doc.line(line + 1).from + character;

/** The extents of what is not code: strings, comments, and the character data of direct constructors. */
export const maskedIn = (state: EditorState) => maskedOf(analysisOf(state), offsetAt(state.doc));
