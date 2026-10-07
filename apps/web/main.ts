/**
 * A playground for the CodeMirror package of BaseX XQuery support. The page has no server and no LSP: the language support
 * runs in the browser. Besides it, the page shows an outline of the declarations and a status line, which it takes from the
 * package (the outline) and from the error marks (their number), and a chooser of themes to try the colours with.
 */
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { diagnosticCount, forEachDiagnostic, lintGutter, type Diagnostic } from '@codemirror/lint';
import { basicSetup } from 'codemirror';
import { xquery, xqueryOutline } from '@basex/codemirror-lang-xquery';
import { samples } from './samples.ts';
import csvFunctions from './samples/csv-functions.txt';
import { xmlMarkdown } from 'basex-cm6/xml-markdown';
import { themes, type Theme } from './themes.ts';

const outline = document.getElementById('outline') as HTMLUListElement;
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
    outline.replaceChildren(...declarations.map(d => {
      const item = document.createElement('li');
      item.className = `kind-${d.kind}`;
      item.innerHTML = `<b></b> <span></span>`;
      item.querySelector('b')!.textContent = d.name;
      item.querySelector('span')!.textContent = d.detail ?? d.kind;
      item.onclick = () => { view.dispatch({ selection: { anchor: d.nameBegin, head: d.nameEnd }, scrollIntoView: true }); view.focus(); };
      return item;
    }));
    // without the analysis of a whole XQuery document, there is nothing to count, and "0" would say that the text is in order
    status.textContent = current.analysis ? `${declarations.length} declarations, ${diagnosticCount(view.state)} marks` : 'colours only: no analysis in this language';
  }
});

/** The list of the problems: the diagnostics of the editor of every severity, in the order of the text, and a click selects what they mark. */
const problemList = document.getElementById('problems-list') as HTMLUListElement;
const problemCount = document.getElementById('problems-count') as HTMLElement;
const SYMBOLS: Record<string, string> = { error: '\u25CF', warning: '\u25B2', info: '\u25C6', hint: '\u25CB' };   // by shape as well as by colour

const problems = ViewPlugin.fromClass(class {
  shown = '';
  constructor(view: EditorView) { this.show(view); }
  update(update: ViewUpdate) { this.show(update.view); }   // the marks arrive in a transaction of their own: look at them each time
  show(view: EditorView) {
    const found: { from: number; to: number; diagnostic: Diagnostic }[] = [];
    forEachDiagnostic(view.state, (diagnostic, from, to) => found.push({ from, to, diagnostic }));
    found.sort((a, b) => a.from - b.from || a.to - b.to);
    // the lines and columns are part of what is shown, and move with an edit before them even if the offsets and messages do not
    const positions = found.map(f => { const line = view.state.doc.lineAt(f.from); return `${line.number}:${f.from - line.from + 1}`; });
    const key = JSON.stringify(found.map((f, i) => [positions[i], f.from, f.to, f.diagnostic.severity, f.diagnostic.message, f.diagnostic.source]));
    if (key === this.shown) return;
    this.shown = key;
    const counts = ['error', 'warning', 'info', 'hint'].map(s => [s, found.filter(f => f.diagnostic.severity === s).length] as const).filter(([, n]) => n > 0);
    problemCount.textContent = counts.length ? counts.map(([s, n]) => `${n} ${s}${n > 1 && s !== 'info' ? 's' : ''}`).join(', ') : 'none';
    if (!found.length) { problemList.innerHTML = '<li class="none">No problems.</li>'; return; }
    problemList.replaceChildren(...found.map(({ from, to, diagnostic }, index) => {
      const item = document.createElement('li');
      item.className = diagnostic.severity;
      item.tabIndex = 0;
      item.innerHTML = '<span class="severity"></span><span class="position"></span><span class="message"></span><span class="source"></span>';
      item.querySelector('.severity')!.textContent = SYMBOLS[diagnostic.severity];
      item.querySelector('.position')!.textContent = positions[index];
      item.querySelector('.message')!.textContent = diagnostic.message;
      item.querySelector('.message')!.setAttribute('title', diagnostic.message);
      item.querySelector('.source')!.textContent = diagnostic.source ?? '';
      const go = () => { view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true }); view.focus(); };
      item.onclick = go;
      item.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { go(); event.preventDefault(); } };
      return item;
    }));
  }
});

const problemsTitle = document.getElementById('problems-title') as HTMLElement;
const toggleProblems = () => {   // the pane can be folded away, to give the editor the room
  const closed = document.getElementById('problems')!.classList.toggle('closed');
  problemsTitle.setAttribute('aria-expanded', String(!closed));
};
problemsTitle.onclick = toggleProblems;
problemsTitle.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { toggleProblems(); event.preventDefault(); } };

/** The remembered theme, if the browser lets the page remember one. */
const REMEMBERED = 'basex-playground-theme';
const remembered = () => { try { return localStorage.getItem(REMEMBERED) ?? undefined; } catch { return undefined; } };
const remember = (name: string) => { try { localStorage.setItem(REMEMBERED, name); } catch { /* the choice is only not kept */ } };

// the page follows the setting of the system, also when it changes; its theme of the editor is chosen by it once, where none is remembered
const system = matchMedia('(prefers-color-scheme: dark)');
const follow = () => document.documentElement.classList.toggle('vars-dark', system.matches);
follow();
system.addEventListener('change', follow);

const theme = new Compartment();
let selected: Theme = themes.find(t => t.name === remembered()) ?? themes.find(t => t.name === (system.matches ? 'BaseX dark' : 'BaseX light'))!;

/**
 * The languages of the page: XQuery, with all that the package does for it, and xml-markdown, XML whose text is Markdown, with XQuery in
 * the fenced blocks: it shows the colours of `xqueryEmbedded()`, nested in the Markdown, nested in the XML (the other features are those of a whole XQuery document).
 */
const THEMES_HINT = 'Themes: hover to look, click to keep.';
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

/** The chooser of themes: a light and a dark column; hovering shows a theme in the editor, a click keeps it, the arrow keys move. */
const pane = document.getElementById('themes') as HTMLElement;
const active = document.getElementById('theme-active') as HTMLElement;
const preview = document.getElementById('theme-preview') as HTMLElement;
const entries = new Map<Theme, HTMLElement>();
const list = document.getElementById('theme-select') as HTMLSelectElement;   // the chooser where the column is not shown

/** The name of the theme that is only looked at, in the header, where the full name is also the tooltip as it may be cut off. */
function showPreview(name: string) {
  preview.textContent = name;
  preview.parentElement!.title = name ? `preview: ${name}` : '';
}

function show(t: Theme) { view.dispatch({ effects: theme.reconfigure(t.extension) }); }

function mark() {
  for (const [t, element] of entries) {
    element.classList.toggle('selected', t === selected);
    element.setAttribute('aria-selected', String(t === selected));
    element.tabIndex = t === selected ? 0 : -1;
  }
  active.textContent = selected.name;
  active.parentElement!.title = `active: ${selected.name}`;
  showPreview('');
  list.value = selected.name;
}

function choose(t: Theme) { selected = t; show(t); mark(); remember(t.name); }

for (const light of [true, false]) {
  const column = document.createElement('div');
  column.className = 'column';
  column.innerHTML = `<h3>${light ? 'Light' : 'Dark'}</h3>`;
  const group = themes.filter(t => t.light === light);
  group.forEach((t, index) => {
    const element = document.createElement('div');
    element.className = 'theme';
    element.role = 'option';
    element.tabIndex = t === selected ? 0 : -1;
    element.textContent = t.name;
    element.onmouseenter = () => { show(t); showPreview(t === selected ? '' : t.name); };
    element.onclick = () => choose(t);
    element.onkeydown = event => {
      const other = themes.filter(o => o.light !== light);
      const target = event.key === 'ArrowDown' ? group[index + 1] : event.key === 'ArrowUp' ? group[index - 1]
        : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? other[Math.min(index, other.length - 1)] : undefined;
      if (event.key === 'Enter' || event.key === ' ') choose(t);
      else if (target) { entries.get(target)!.focus(); show(target); showPreview(target === selected ? '' : target.name); }
      else return;
      event.preventDefault();
    };
    column.append(element);
    entries.set(t, element);
  });
  pane.append(column);
}
for (const light of [true, false]) {
  const group = document.createElement('optgroup');
  group.label = light ? 'Light' : 'Dark';
  for (const t of themes.filter(o => o.light === light)) group.append(new Option(t.name));
  list.append(group);
}
list.onchange = () => choose(themes.find(t => t.name === list.value)!);
pane.onmouseleave = () => { show(selected); showPreview(''); };   // what was only looked at is not kept
pane.addEventListener('focusout', (event: FocusEvent) => { if (!pane.contains(event.relatedTarget as Node | null)) { show(selected); showPreview(''); } });
mark();
