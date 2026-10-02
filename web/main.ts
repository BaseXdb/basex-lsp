/**
 * A prototype of a browser editor for XQuery with CodeMirror 6. There is no language server and no LSP: the page calls
 * the analysis of basex-lsp directly (`analyze`, a pure function), and turns its result into colours, error markers,
 * folding, an outline, and go to definition within the document.
 */
import { EditorState, RangeSetBuilder, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { foldService } from '@codemirror/language';
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { basicSetup } from 'codemirror';
import { analyze } from '../src/analysis.ts';
import { declarationOf, occurrenceAt, referencesOf } from '../src/navigate.ts';
import { tokenTypes, type Analysis } from '../src/model.ts';
import { samples } from './samples.ts';

/** The analysis of the text, and the colours that come from it. */
interface Result { analysis: Analysis; colours: DecorationSet; ms: number }

const marks = Object.fromEntries(tokenTypes.map(type => [type, Decoration.mark({ class: `tok-${type}` })]));

function compute(doc: Text): Result {
  const start = performance.now();
  const analysis = analyze(doc.toString());
  const builder = new RangeSetBuilder<Decoration>();
  for (const t of analysis.tokens) {   // the tokens of the analysis are per line, and in order
    const from = doc.line(t.line + 1).from + t.start;
    builder.add(from, from + t.length, marks[t.type]);
  }
  return { analysis, colours: builder.finish(), ms: performance.now() - start };
}

const result = StateField.define<Result>({
  create: state => compute(state.doc),
  update: (value, tr) => tr.docChanged ? compute(tr.newDoc) : value,
  provide: field => EditorView.decorations.from(field, value => value.colours),
});

/** The declaration of the name at the cursor, and all its uses, are marked. */
const occurrenceMark = Decoration.mark({ class: 'occurrence' });
const occurrences = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(update: ViewUpdate) { if (update.docChanged || update.selectionSet) this.decorations = this.build(update.view); }
  build(view: EditorView): DecorationSet {
    const { occurrences: all } = view.state.field(result).analysis;
    const at = occurrenceAt(all, view.state.selection.main.head);
    const declaration = at < 0 ? -1 : declarationOf(all, at);
    if (declaration < 0) return Decoration.none;
    return Decoration.set(referencesOf(all, declaration, true).map(i => occurrenceMark.range(all[i].begin, all[i].end)), true);
  }
}, { decorations: plugin => plugin.decorations });

/** Moves the cursor to the declaration of the name at the cursor. */
function goToDefinition(view: EditorView, pos = view.state.selection.main.head): boolean {
  const { occurrences: all } = view.state.field(result).analysis;
  const at = occurrenceAt(all, pos);
  const declaration = at < 0 ? -1 : declarationOf(all, at);
  if (declaration < 0) return false;
  view.dispatch({ selection: { anchor: all[declaration].begin, head: all[declaration].end }, scrollIntoView: true });
  return true;
}

const diagnostics = linter(view => {
  const doc = view.state.doc;
  return view.state.field(result).analysis.errors.map((e): Diagnostic => ({
    from: Math.min(e.begin, doc.length),
    to: Math.min(Math.max(e.end, e.begin + 1), doc.length),
    severity: e.ambiguous ? 'info' : 'error',   // an ambiguity of the grammar is no reason to call the text wrong
    message: e.message,
    source: e.ambiguous ? 'ambiguous-input' : 'XPST0003',
  }));
}, { delay: 0 });

const folding = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  const fold = state.field(result).analysis.folds.find(f => f.startLine === line.number - 1);
  return fold ? { from: line.to, to: state.doc.line(Math.min(fold.endLine + 1, state.doc.lines)).to } : null;
});

const outline = document.getElementById('outline') as HTMLUListElement;
const status = document.getElementById('status') as HTMLElement;

/** Shows the outline of the prolog, and a status line. */
const panels = ViewPlugin.fromClass(class {
  constructor(view: EditorView) { this.show(view); }
  update(update: ViewUpdate) { if (update.docChanged) this.show(update.view); }
  show(view: EditorView) {
    const { analysis, ms } = view.state.field(result);
    outline.replaceChildren(...analysis.declarations.map(d => {
      const item = document.createElement('li');
      item.className = `kind-${d.kind}`;
      item.innerHTML = `<b></b> <span></span>`;
      item.querySelector('b')!.textContent = d.name;
      item.querySelector('span')!.textContent = d.detail ?? d.kind;
      item.onclick = () => { view.dispatch({ selection: { anchor: d.nameBegin, head: d.nameEnd }, scrollIntoView: true }); view.focus(); };
      return item;
    }));
    const errors = analysis.errors.filter(e => !e.ambiguous).length, hints = analysis.errors.length - errors;
    status.textContent = `${analysis.tokens.length} tokens, ${analysis.declarations.length} declarations, ${errors} errors`
      + (hints ? `, ${hints} hint` : '') + `, analyzed in ${ms.toFixed(1)} ms`;
  }
});

const view = new EditorView({
  parent: document.getElementById('editor')!,
  state: EditorState.create({
    doc: samples[0].text,
    extensions: [
      basicSetup, result, occurrences, diagnostics, lintGutter(), folding, panels,
      keymap.of([{ key: 'F12', run: goToDefinition }]),
      EditorView.domEventHandlers({   // Ctrl-click, or Cmd-click, goes to the definition
        mousedown(event, view) {
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if ((event.ctrlKey || event.metaKey) && pos !== null && goToDefinition(view, pos)) { event.preventDefault(); return true; }
          return false;
        },
      }),
    ],
  }),
});

const select = document.getElementById('sample') as HTMLSelectElement;
for (const sample of samples) select.add(new Option(sample.name));
select.onchange = () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: samples[select.selectedIndex].text } });
