/**
 * The playground for the CodeMirror package of BaseX XQuery support. The page has no server and no LSP: the language support
 * runs in the browser. Besides it, the page shows an outline of the declarations and a status line, which it takes from the
 * package (the outline) and from the error marks (their number), and a chooser of themes to try the colours with.
 */
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { diagnosticCount, forEachDiagnostic, lintGutter, type Diagnostic } from '@codemirror/lint';
import { basicSetup } from 'codemirror';
import { xquery, xqueryOutline } from '@basex/codemirror-lang-xquery';
import { samples } from './samples.ts';
import csvFunctions from './samples/csv-functions.txt';
import { xmlMarkdown } from 'basex-cm6/xml-markdown';
import { themes, type Theme } from './themes.ts';
import { followSystem, frameable, initialTheme, problemList, showOutline, themeChooser, THEMES_HINT } from './ui.ts';

const status = document.getElementById('status') as HTMLElement;

/** Shows the outline of the prolog, and a status line. */
const panels = ViewPlugin.fromClass(class {
  constructor(view: EditorView) { this.show(view); }
  update(update: ViewUpdate) {
    // the error marks arrive after the change: the status line follows their number
    if (update.docChanged || diagnosticCount(update.state) !== diagnosticCount(update.startState)) this.show(update.view);
  }
  show(view: EditorView) {
    const declarations = xqueryOutline(view.state);
    showOutline(declarations, d => { view.dispatch({ selection: { anchor: d.nameBegin, head: d.nameEnd }, scrollIntoView: true }); view.focus(); });
    // without the analysis of a whole XQuery document, there is nothing to count, and "0" would say that the text is in order
    status.textContent = current.analysis ? `${declarations.length} declarations, ${diagnosticCount(view.state)} marks` : 'colours only: no analysis in this language';
  }
});

const showProblems = problemList();

/** The diagnostics of the editor of every severity, in the order of the text; a click selects what they mark. */
const problems = ViewPlugin.fromClass(class {
  constructor(view: EditorView) { this.show(view); }
  update(update: ViewUpdate) { this.show(update.view); }   // the marks arrive in a transaction of their own: look at them each time
  show(view: EditorView) {
    const found: { from: number; to: number; diagnostic: Diagnostic }[] = [];
    forEachDiagnostic(view.state, (diagnostic, from, to) => found.push({ from, to, diagnostic }));
    found.sort((a, b) => a.from - b.from || a.to - b.to);
    showProblems(found.map(({ from, to, diagnostic }) => {
      const line = view.state.doc.lineAt(from);
      return {
        severity: diagnostic.severity, line: line.number, column: from - line.from + 1, message: diagnostic.message, source: diagnostic.source ?? '',
        go: () => { view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true }); view.focus(); },
      };
    }));
  }
});

followSystem();
const theme = new Compartment();
const offered = { all: themes, light: 'BaseX light', dark: 'BaseX dark', key: 'basex-playground-theme' };
const selected: Theme = initialTheme(offered);

/**
 * The languages of the page: XQuery, with all that the package does for it, and xml-markdown, XML whose text is Markdown, with XQuery in
 * the fenced blocks: it shows the colours of `xqueryEmbedded()`, nested in the Markdown, nested in the XML (the other features are those of a whole XQuery document).
 */
const languages = [
  {
    name: 'XQuery', extensions: () => [xquery(), lintGutter()], samples, analysis: true,
    hint: `F12 or Ctrl-click: go to definition. Ctrl-Space: completion. Hover on a call, or type its arguments: signature. Problems: click to select. ${THEMES_HINT}`,
  },
  {
    // the fenced blocks are coloured by the tokens of the parser: errors, outline, completion and the rest belong to a whole document
    name: 'XML + Markdown, with XQuery nested', extensions: () => [xmlMarkdown()], samples: [{ name: 'BaseX wiki: CSV Functions', text: csvFunctions }], analysis: false,
    hint: `XQuery in the fenced blocks, nested in Markdown, nested in XML: colours only; errors, outline and completion are those of the language XQuery. ${THEMES_HINT}`,
  },
];
const LANGUAGE = 'basex-playground-language';
const rememberedLanguage = () => { try { return Number(localStorage.getItem(LANGUAGE)); } catch { return 0; } };
let current = languages[rememberedLanguage()] ?? languages[0];
const language = new Compartment();

const view = new EditorView({
  parent: document.getElementById('editor')!,
  state: EditorState.create({ doc: current.samples[0].text, extensions: [basicSetup, theme.of(selected.extension), language.of(current.extensions()), panels, problems] }),
});

const select = document.getElementById('sample') as HTMLSelectElement;
const chooser = document.getElementById('language') as HTMLSelectElement;
const hint = document.getElementById('hint') as HTMLElement;
for (const l of languages) chooser.add(new Option(l.name));
chooser.value = current.name;

/** Fills the list of samples of the language, and puts the first into the editor if the language has changed. */
function chooseLanguage(l: typeof current, replace: boolean) {
  current = l;
  hint.textContent = l.hint;
  document.body.classList.toggle('colours-only', !l.analysis);   // the panes of the analysis are left out where there is none
  select.replaceChildren(...l.samples.map(sample => new Option(sample.name)));
  if (!replace) return;
  view.dispatch({ effects: language.reconfigure(l.extensions()), changes: { from: 0, to: view.state.doc.length, insert: l.samples[0].text } });
  try { localStorage.setItem(LANGUAGE, String(languages.indexOf(l))); } catch { /* the choice is only not kept */ }
}
chooseLanguage(current, false);
chooser.onchange = () => chooseLanguage(languages[chooser.selectedIndex], true);
select.onchange = () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: current.samples[select.selectedIndex].text } });

const chooserOfThemes = themeChooser(offered, selected, t => view.dispatch({ effects: theme.reconfigure(t.extension) }));

// only XQuery is told and taken
frameable(chooserOfThemes, () => current.analysis ? { text: view.state.doc.toString(), sample: select.selectedIndex, anchor: view.state.selection.main.anchor, head: view.state.selection.main.head } : undefined, content => {
  if (!current.analysis) {
    chooseLanguage(languages[0], false);
    chooser.value = current.name;
    view.dispatch({ effects: language.reconfigure(current.extensions()) });
  }
  select.selectedIndex = content.sample;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content.text }, annotations: Transaction.addToHistory.of(false) });
  const at = (offset: number) => Math.min(offset, view.state.doc.length);
  view.dispatch({ selection: { anchor: at(content.anchor), head: at(content.head) }, scrollIntoView: true });
  view.focus();
});
