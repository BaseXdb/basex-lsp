/**
 * A playground for the CodeMirror package of BaseX XQuery support. The page has no server and no LSP: the language support
 * runs in the browser. Besides it, the page shows an outline of the declarations and a status line, which it takes from the
 * package (the outline) and from the error marks (their number).
 */
import { EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { diagnosticCount, lintGutter } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { xquery, xqueryOutline } from '@basex/codemirror-lang-xquery';
import { samples } from './samples.ts';

/** The colours of the page, by the Lezer tags that the language support uses: the page decides how XQuery looks. */
const colours = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--keyword)' },
  { tag: tags.string, color: 'var(--string)' },
  { tag: tags.number, color: 'var(--number)' },
  { tag: tags.operator, color: 'var(--operator)' },
  { tag: tags.comment, color: 'var(--comment)', fontStyle: 'italic' },
  { tag: tags.regexp, color: 'var(--regexp)' },
  { tag: tags.annotation, color: 'var(--decorator)' },
  { tag: tags.variableName, color: 'var(--variable)' },
  { tag: tags.function(tags.variableName), color: 'var(--function)' },
  { tag: tags.function(tags.propertyName), color: 'var(--method)' },
  { tag: tags.local(tags.variableName), color: 'var(--parameter)' },
  { tag: tags.namespace, color: 'var(--namespace)' },
  { tag: tags.typeName, color: 'var(--type)' },
  { tag: tags.className, color: 'var(--class)' },
  { tag: tags.angleBracket, color: 'var(--macro)' },
  { tag: tags.propertyName, color: 'var(--property)' },
  { tag: tags.constant(tags.name), color: 'var(--enumMember)' },
]));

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
    status.textContent = `${declarations.length} declarations, ${diagnosticCount(view.state)} marks`;
  }
});

const view = new EditorView({
  parent: document.getElementById('editor')!,
  state: EditorState.create({ doc: samples[0].text, extensions: [basicSetup, colours, xquery(), lintGutter(), panels] }),
});

const select = document.getElementById('sample') as HTMLSelectElement;
for (const sample of samples) select.add(new Option(sample.name));
select.onchange = () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: samples[select.selectedIndex].text } });
