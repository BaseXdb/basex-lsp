import { highlightingFor } from '@codemirror/language';
import { RangeSetBuilder, type EditorState } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags, type Tag } from '@lezer/highlight';
import { tokenTypes, type TokenType } from '@basex/core';
import { analysisField, analysisOf } from './analysis.ts';

/** The Lezer tags of the token types, so that the colours come from the highlight style of the editor, whatever it is. */
export const TAGS: Record<TokenType, Tag> = {
  keyword: tags.keyword, string: tags.string, number: tags.number, operator: tags.operator, comment: tags.comment,
  regexp: tags.regexp, decorator: tags.annotation, variable: tags.variableName, function: tags.function(tags.variableName),
  method: tags.function(tags.propertyName), parameter: tags.local(tags.variableName), namespace: tags.namespace,
  type: tags.typeName, class: tags.className, property: tags.propertyName, enumMember: tags.constant(tags.name),
  macro: tags.angleBracket,
};

/** The colours: a mark for each token of the analysis, with the class of the highlight style, and `cm-xq-<type>` as a fallback. */
export function highlightDecorations(state: EditorState): DecorationSet {
  const marks = new Map<TokenType, Decoration>();
  for (const type of tokenTypes) {
    marks.set(type, Decoration.mark({ class: [`cm-xq-${type}`, highlightingFor(state, [TAGS[type]])].filter(Boolean).join(' ') }));
  }
  const { doc } = state, builder = new RangeSetBuilder<Decoration>();
  for (const t of analysisOf(state).tokens) {   // in order, and by line
    const from = doc.line(t.line + 1).from + t.start;
    builder.add(from, from + t.length, marks.get(t.type)!);
  }
  return builder.finish();
}

/** The marks are made again when the text changes, and when the configuration does: the highlight style may be another one. */
export const marksStale = (update: Pick<ViewUpdate, 'docChanged' | 'transactions'>) =>
  update.docChanged || update.transactions.some(tr => tr.reconfigured);

export const highlighting = [analysisField, ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: { state: EditorState }) { this.decorations = highlightDecorations(view.state); }
  update(update: ViewUpdate) { if (marksStale(update)) this.decorations = highlightDecorations(update.state); }
}, { decorations: plugin => plugin.decorations })];
