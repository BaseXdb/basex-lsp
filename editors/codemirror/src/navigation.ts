import { Prec } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { declarationOf, definitionTargetAt, matchingTagsAt, occurrenceAt, referencesOf } from '@basex/core';
import { analysisField, analysisOf } from './analysis.ts';
import { followImport } from './modules.ts';

/** The ranges of the declaration of the name at an offset, and of all its uses, in text order. */
export function occurrencesAt(view: EditorView, pos: number): [number, number][] {
  const { occurrences } = analysisOf(view.state);
  const at = occurrenceAt(occurrences, pos);
  const declaration = at < 0 ? -1 : declarationOf(occurrences, at);
  return declaration < 0 ? [] : referencesOf(occurrences, declaration, true).map(i => [occurrences[i].begin, occurrences[i].end]);
}

const occurrenceMark = Decoration.mark({ class: 'cm-xq-occurrence' });

/** The declaration of the name at the cursor, and all its uses, are marked; so are the two names of the tags of an element. */
const occurrences = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(update: ViewUpdate) { if (update.docChanged || update.selectionSet) this.decorations = this.build(update.view); }
  build(view: EditorView): DecorationSet {
    const head = view.state.selection.main.head, found = occurrencesAt(view, head);
    // on a name in a tag, the name in the other tag of the element is marked as well
    return Decoration.set((found.length ? found : matchingTagsAt(analysisOf(view.state), head)).map(([from, to]) => occurrenceMark.range(from, to)), true);
  }
}, { decorations: plugin => plugin.decorations });

/** Selects a range of the document and scrolls to it, as when going to a definition. */
export function reveal(view: EditorView, begin: number, end: number): void {
  view.dispatch({ selection: { anchor: begin, head: end }, scrollIntoView: true });
  view.focus();
}

/**
 * Selects the declaration of the name at a position (by default the cursor), or, if it is not declared in the document and
 * the host gives modules, has the imported module opened; so is the module of an import, on its location hint.
 */
export function goToDefinition(view: EditorView, pos = view.state.selection.main.head): boolean {
  const target = definitionTargetAt(view.state.doc.toString(), analysisOf(view.state), pos);
  if (!target) return false;
  if (target.kind !== 'local') return followImport(view, target);
  reveal(view, target.occurrence.begin, target.occurrence.end);
  return true;
}

/**
 * Goes to the definition of a name that was clicked. The cursor is put on that name first, so that it is there when the
 * user comes back from another module.
 */
export function clickDefinition(view: EditorView, pos: number): boolean {
  const { selection } = view.state;
  view.dispatch({ selection: { anchor: pos } });
  if (goToDefinition(view, pos)) return true;
  view.dispatch({ selection });
  return false;
}

/** Occurrences are marked, and F12 or Ctrl-click (Cmd-click) goes to the definition. */
export const navigation = [
  analysisField, occurrences,
  Prec.high(keymap.of([{ key: 'F12', run: view => goToDefinition(view) }])),
  EditorView.domEventHandlers({
    mousedown(event, view) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if ((event.ctrlKey || event.metaKey) && pos !== null && clickDefinition(view, pos)) { event.preventDefault(); return true; }
      return false;
    },
  }),
];
