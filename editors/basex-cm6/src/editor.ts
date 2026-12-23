/**
 * The CodeMirror 6 editor of the BaseX DBA, as a replacement for the CodeMirror 5 of its first versions: `fromTextArea` turns a textarea
 * into an editor, and the handle that it returns has the shape that the DBA uses (`getValue`, `setValue`, `historySize`, ...).
 */
import { Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor,
  rectangularSelection, crosshairCursor,
} from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, undoDepth, indentWithTab } from '@codemirror/commands';
import { foldGutter, foldKeymap, bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle, forceParsing } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { lintKeymap } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import { materialLight } from '@fsegurai/codemirror-theme-bundle';
import { refreshModules, type XQueryModules } from '@basex/codemirror-lang-xquery';
import { diagnosticsOf, languageOf } from './languages.ts';

/** What the DBA passes to `fromTextArea`. */
export interface Options {
  /** "xquery" | "xml" | "xml-markdown" | "json" | "html" | "text" */
  language?: string;
  /** a read-only editor, as for the output of a query */
  readOnly?: boolean;
  /** marks the syntax errors of the language, in the gutter and in the text */
  parseErrors?: boolean;
  /** gives XQuery the modules that it imports, and opens them (go to definition across modules) */
  modules?: XQueryModules;
  extraKeys?: { key: string; run: (view: EditorView) => boolean }[];
  /** called after the document has changed */
  onChange?: () => void;
  /** called after the selection has changed */
  onSelectionChange?: () => void;
}

export function fromTextArea(textarea: HTMLTextAreaElement, opts: Options = {}) {
  const readOnly = !!opts.readOnly;
  let currentLanguage = opts.language;   // tracked so that setLanguage can skip redundant reconfigures

  // Follow the OS colour scheme, like the DBA's own @media (prefers-color-scheme) rules in static/style.css. Read live so a scheme change can reconfigure it.
  const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
  const colorTheme = () => darkScheme.matches ? oneDark : materialLight;

  // Compartments, so that the handle can imitate CodeMirror 5's mutable options and swap the colour theme on an OS light/dark change:
  //  - historyComp: clearHistory() resets just the undo stack (CM6 has no direct clearHistory command)
  //  - readOnlyComp: setOption("readOnly", …) toggles editability at runtime
  //  - themeComp: reconfigured when the prefers-color-scheme media query changes
  //  - languageComp and diagnosticsComp: setLanguage(name) switches the language and the marks of its errors at runtime, e.g. the
  //    result pane adapting to XML / JSON / HTML / text per query result
  const historyComp = new Compartment(), readOnlyComp = new Compartment(), themeComp = new Compartment();
  const languageComp = new Compartment(), diagnosticsComp = new Compartment();
  // read-only, but still focusable/selectable so Ctrl-A + Ctrl-C work in the result view like the old <textarea readonly> (edits are blocked by readOnly)
  const readOnlyExt: Extension = [EditorState.readOnly.of(true)];

  // Structural frame, kept ahead of the material theme so these specific properties win over it (material sets its own background + syntax
  // colours, which we do want; it also sets a focus outline, which we don't).
  const frameTheme = EditorView.theme({
    // a static themed border, matching the old CM5 look; self-contained in the bundle (not an external .codemirror class). Colour follows --border.
    '&': { border: '1px solid var(--border, #aaa)' },
    '&.cm-focused': { outline: 'none' },   // drop the default/material focus ring
    // enable vertical scrolling when the resize logic fixes a pixel height (base theme only sets overflow-x); without a fixed height the editor
    // still grows with its content, as the old integration did
    '.cm-scroller': { overflow: 'auto' },
  });

  const extraKeymap = (opts.extraKeys ?? []).map(k => ({ key: k.key, run: k.run, preventDefault: true }));

  const updateListener = EditorView.updateListener.of(update => {
    if (update.docChanged) {
      textarea.value = update.state.doc.toString();   // mirror the document back into the textarea (CodeMirror 5's cm.save())
      opts.onChange?.();
    }
    if (update.selectionSet) opts.onSelectionChange?.();
  });

  // Interactive features. A read-only pane (the query result) keeps line numbers, code folding, cursor navigation and select-all (Ctrl/Cmd-A),
  // so its text can be folded, selected and copied like a normal read-only code view; the edit-only extras (history, autocomplete, bracket
  // closing, …) are dropped. (Copy itself is CodeMirror's native copy handler: no key binding needed.)
  const interactive: Extension[] = readOnly ? [
    lineNumbers(), foldGutter(), keymap.of([...defaultKeymap, ...foldKeymap]),
  ] : [
    lineNumbers(), foldGutter(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), historyComp.of(history()),
    dropCursor(), rectangularSelection(), crosshairCursor(), indentOnInput(), closeBrackets(), autocompletion(),
    keymap.of([...extraKeymap, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
  ];

  const state = EditorState.create({
    doc: textarea.value,
    extensions: [
      // earliest = highest precedence: our frame wins its properties, and the colour theme's syntax highlighting wins over the default one
      frameTheme,
      themeComp.of(colorTheme()),
      highlightSpecialChars(),
      drawSelection(),
      bracketMatching(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      EditorView.lineWrapping,
      languageComp.of(languageOf(opts.language, opts.parseErrors, opts.modules)),
      diagnosticsComp.of(diagnosticsOf(opts.language, opts.parseErrors)),
      readOnlyComp.of(readOnly ? readOnlyExt : []),
      ...interactive,
      updateListener,
    ],
  });

  const view = new EditorView({ state });

  // insert the editor right after the (now hidden) textarea, like fromTextArea
  textarea.style.display = 'none';
  if (textarea.form) textarea.form.addEventListener('submit', () => { textarea.value = view.state.doc.toString(); });
  textarea.parentNode!.insertBefore(view.dom, textarea.nextSibling);

  // swap material light/dark when the OS colour scheme changes, mirroring the DBA's own prefers-color-scheme CSS
  const onScheme = () => view.dispatch({ effects: themeComp.reconfigure(colorTheme()) });
  darkScheme.addEventListener('change', onScheme);

  const setDoc = (value: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });

  const textOffsetAtHeight = (height: number): number => {
    const block = view.lineBlockAtHeight(Math.max(0, Math.min(view.contentHeight, height)));
    const coords = view.coordsAtPos(block.from);
    if (!coords) return block.from;
    return view.posAtCoords({ x: coords.left, y: view.documentTop + block.top + Math.max(0, Math.min(block.height, height - block.top)) }) ?? block.from;
  };

  return {
    /** selects a range and shows it in the middle of the editor, as after going to a definition in another file */
    select(begin: number, end: number) {
      const length = view.state.doc.length, anchor = Math.min(Math.max(0, begin), length), head = Math.min(Math.max(0, end), length);
      view.dispatch({ selection: { anchor, head }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
      view.focus();
    },
    /** loads the modules of the imports again, as after one of them has been saved */
    refreshModules: () => refreshModules(view),
    /** underlying EditorView, for callers that need CM6 directly */
    view,
    /** DOM wrapper element (.cm-editor) */
    dom: view.dom,
    getValue: () => view.state.doc.toString(),
    setValue(value?: unknown) { setDoc(value == null ? '' : String(value)); },
    selectionStart: () => view.state.selection.main.from,
    scrollTop: () => view.scrollDOM.scrollTop,
    visibleHeight: () => view.scrollDOM.clientHeight,
    textOffsetAtHeight,
    selectLine(lineNo: number) {
      const line = view.state.doc.line(Math.min(Math.max(1, lineNo | 0), view.state.doc.lines));
      view.dispatch({ selection: EditorSelection.range(line.from, line.to), effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
      view.focus();
    },
    onScroll(fn: () => void) {
      view.scrollDOM.addEventListener('scroll', fn);
      return () => view.scrollDOM.removeEventListener('scroll', fn);
    },
    // CodeMirror-5 shape: editor.js reads historySize().undo
    historySize: () => ({ undo: undoDepth(view.state), redo: 0 }),
    clearHistory() {
      view.dispatch({ effects: historyComp.reconfigure([]) });
      view.dispatch({ effects: historyComp.reconfigure(history()) });
    },
    // CodeMirror-5 shape: setCursor({ line, ch }) with 0-based line/column
    setCursor(pos: { line: number; ch: number }) {
      const line = view.state.doc.line(Math.min(Math.max(1, (pos.line | 0) + 1), view.state.doc.lines));
      view.dispatch({ selection: EditorSelection.cursor(Math.min(line.from + Math.max(0, pos.ch | 0), line.to)), scrollIntoView: true });
    },
    // CodeMirror-5 shape: only "readOnly" is toggled by the DBA
    setOption(name: string, value: unknown) {
      if (name === 'readOnly') view.dispatch({ effects: readOnlyComp.reconfigure(value ? readOnlyExt : []) });
    },
    focus() { view.focus(); },
    hasFocus: () => view.hasFocus,
    /**
     * Switches the language, and the marks of its syntax errors, at runtime: "xml" | "xml-markdown" | "html" | "xquery" | "json" | "text".
     * A no-op when the language is unchanged, so it is cheap to call on every file-name keystroke (no needless re-parse).
     */
    setLanguage(name?: string) {
      if (name === currentLanguage) return;
      currentLanguage = name;
      view.dispatch({ effects: [languageComp.reconfigure(languageOf(name, opts.parseErrors, opts.modules)), diagnosticsComp.reconfigure(diagnosticsOf(name, opts.parseErrors))] });
      // parse the visible range synchronously so the new highlighting shows at once; otherwise a parser finishes in idle time and the repaint
      // would wait for the next transaction (e.g. an editor keystroke)
      forceParsing(view, view.viewport.to, 100);
    },
    /** width is ignored (CSS-driven); height in px sizes the editor */
    setSize(_width: unknown, height?: number | string) {
      view.dom.style.height = typeof height === 'number' ? `${height}px` : (height || '');
    },
    destroy() {
      darkScheme.removeEventListener('change', onScheme);
      view.destroy();
      textarea.style.display = '';
    },
  };
}
