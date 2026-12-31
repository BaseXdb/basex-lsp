import type * as M from 'monaco-editor';
import {
  analyze, tokenTypes, hoverAt, signatureHelpAt, completionsAt, maskedOf, definitionTargetAt, renameAt, renameTarget, snippetOf,
  cannotRename, defaultMaxAnalysisLength, diagnosticsOf, highlightsAt, outlineOf, semanticData, signatureMarkdown, signatureNote, tooLongMessage, usesAt,
  type Analysis, type Definition,
} from '@basex/core';
import config from '../../../assets/language-configuration.json' with { type: 'json' };
import { grammar } from './grammar.ts';

export interface XQueryOptions {
  /** The id of the language. */
  languageId?: string;
  /**
   * The longest document, in characters, that is analyzed: the analysis is made again at every change. A longer document has no
   * colours, marks or completion, and one information that says so. `Infinity` analyzes every document; the default is 1,000,000.
   */
  maxAnalysisLength?: number;
}

/** A declaration of the prolog of a document, for an outline. */
export interface XQueryDeclaration {
  kind: 'function' | 'variable' | 'namespace' | 'module' | 'option' | 'type';
  name: string;
  detail?: string;
  nameBegin: number;
  nameEnd: number;
}

export interface XQueryRegistration extends M.IDisposable {
  /** The declarations of the prolog of a model, in text order. */
  outline(model: M.editor.ITextModel): XQueryDeclaration[];
  /**
   * Colours the documents again at once. Call it after `monaco.editor.setTheme`: Monaco drops the colours when the theme
   * changes and asks for them again only after a pause, and it does not tell a language that the theme has changed.
   */
  recolor(): void;
}

/** A pair of the configuration, which the JSON types as any number of strings. */
type Pair = [open: string, close: string];

/** The configuration that the editors share is in the form of VS Code: Monaco takes surrounding pairs as objects only. */
const configuration: M.languages.LanguageConfiguration = {
  comments: { blockComment: config.comments.blockComment as Pair },
  brackets: config.brackets as Pair[],
  autoClosingPairs: config.autoClosingPairs,
  surroundingPairs: config.surroundingPairs.map(([open, close]) => ({ open, close })),
};

export function registerXQuery(monaco: typeof M, { languageId: id = 'xquery', maxAnalysisLength = defaultMaxAnalysisLength }: XQueryOptions = {}): XQueryRegistration {
  const tooLarge = (m: M.editor.ITextModel) => m.getValueLength() > maxAnalysisLength;
  const L = monaco.languages, cache = new WeakMap<M.editor.ITextModel, { version: number; analysis: Analysis }>();
  const analysisOf = (m: M.editor.ITextModel) => {
    let c = cache.get(m);
    if (c?.version !== m.getVersionId()) cache.set(m, c = { version: m.getVersionId(), analysis: analyze(tooLarge(m) ? '' : m.getValue()) });
    return c.analysis;
  };
  const range = (m: M.editor.ITextModel, b: number, e: number) => monaco.Range.fromPositions(m.getPositionAt(b), m.getPositionAt(e));
  const note = (m: M.editor.ITextModel, url?: string, d?: Definition) => signatureNote(offset => m.getPositionAt(offset).lineNumber, url, d);
  const code = (m: M.editor.ITextModel, signature: string, url?: string, d?: Definition) => ({ value: signatureMarkdown(signature, note(m, url, d)) });
  const uses = (m: M.editor.ITextModel, p: M.Position, declaration: boolean) =>
    usesAt(analysisOf(m), m.getOffsetAt(p), declaration).map(u => ({ uri: m.uri, range: range(m, u.begin, u.end) }));
  L.register({ id, extensions: ['.xq', '.xqm', '.xqy', '.xql', '.xqu', '.xquery', '.xpath'] });
  const kind = L.CompletionItemKind, sym = L.SymbolKind;
  const kinds = { variable: kind.Variable, function: kind.Function, keyword: kind.Keyword, class: kind.Class, property: kind.Property };
  const symbols = { function: sym.Function, variable: sym.Variable, namespace: sym.Namespace, module: sym.Module, option: sym.Property, type: sym.Struct };

  const colorsChanged = new monaco.Emitter<void>();
  const subs: M.IDisposable[] = [
    colorsChanged,
    L.setLanguageConfiguration(id, configuration),
    L.setMonarchTokensProvider(id, grammar),
    L.registerDocumentSemanticTokensProvider(id, {
      onDidChange: colorsChanged.event,
      getLegend: () => ({ tokenTypes: [...tokenTypes], tokenModifiers: [] }),
      provideDocumentSemanticTokens(m) {
        return { data: new Uint32Array(semanticData(analysisOf(m).tokens)) };
      },
      releaseDocumentSemanticTokens() {},
    }),
    L.registerHoverProvider(id, { provideHover(m, p) {
      const h = hoverAt(analysisOf(m), m.getOffsetAt(p));
      return h && { range: range(m, h.begin, h.end), contents: [code(m, h.signature, h.documentation, h.definition)] };
    } }),
    L.registerCompletionItemProvider(id, { triggerCharacters: ['$', ':', '/', '@', '<'], provideCompletionItems(m, p) {
      if (tooLarge(m)) return { suggestions: [] };
      const a = analysisOf(m), o = m.getOffsetAt(p), f = completionsAt(m.getValue(), a, maskedOf(a), o);
      if (!f) return { suggestions: [] };
      const replaced = range(m, f.begin, o);
      return { suggestions: f.items.map(i => {
        const s = snippetOf(i);
        return { label: i.label, kind: kinds[i.kind], sortText: i.sort, insertText: s ?? i.insert, range: replaced,
          insertTextRules: s ? L.CompletionItemInsertTextRule.InsertAsSnippet : undefined, documentation: i.signature ? code(m, i.signature, i.documentation, i.definition) : undefined };
      }) };
    } }),
    L.registerSignatureHelpProvider(id, { signatureHelpTriggerCharacters: ['(', ','], provideSignatureHelp(m, p) {
      if (tooLarge(m)) return null;
      const h = signatureHelpAt(m.getValue(), analysisOf(m), m.getOffsetAt(p), { wrap: false });
      if (!h) return h;
      const value = note(m, h.documentation, h.definition);
      const signature = { label: h.label, parameters: h.parameters.map(label => ({ label })), documentation: value ? { value } : undefined };
      return { dispose() {}, value: { activeSignature: 0, activeParameter: h.active, signatures: [signature] } };
    } }),
    L.registerDefinitionProvider(id, { provideDefinition(m, p) {
      const t = definitionTargetAt(m.getValue(), analysisOf(m), m.getOffsetAt(p));
      return t?.kind === 'local' ? { uri: m.uri, range: range(m, t.occurrence.begin, t.occurrence.end) } : null;
    } }),
    L.registerReferenceProvider(id, { provideReferences: (m, p, c) => uses(m, p, c.includeDeclaration) }),
    L.registerDocumentHighlightProvider(id, { provideDocumentHighlights(m, p) {
      return highlightsAt(analysisOf(m), m.getOffsetAt(p)).map(([b, e]) => ({ range: range(m, b, e) }));
    } }),
    L.registerRenameProvider(id, {
      resolveRenameLocation(m, p) {
        const t = renameTarget(analysisOf(m), m.getOffsetAt(p));
        return t ? { range: range(m, t.begin, t.end), text: t.name } : { range: range(m, 0, 0), text: '', rejectReason: cannotRename };
      },
      provideRenameEdits(m, p, name) {
        const r = renameAt(analysisOf(m), m.getOffsetAt(p), name);
        if (!r || 'error' in r) return { edits: [], rejectReason: r?.error ?? cannotRename };
        return { edits: r.edits.map(e => ({ resource: m.uri, versionId: m.getVersionId(), textEdit: { range: range(m, e.begin, e.end), text: name } })) };
      },
    }),
    L.registerFoldingRangeProvider(id, { provideFoldingRanges: m => analysisOf(m).folds.map(f =>
      ({ start: f.startLine + 1, end: f.endLine + 1, kind: f.kind === 'comment' ? L.FoldingRangeKind.Comment : undefined })) }),
    L.registerDocumentSymbolProvider(id, { provideDocumentSymbols: m => outlineOf(analysisOf(m)).map(d => ({
      name: d.name, detail: d.detail ?? '', kind: symbols[d.kind], tags: [], range: range(m, d.begin, d.end), selectionRange: range(m, d.nameBegin, d.nameEnd) })) }),
  ];
  const S = monaco.MarkerSeverity;
  const validate = (m: M.editor.ITextModel) => {
    if (m.getLanguageId() !== id) return monaco.editor.setModelMarkers(m, id, []);   // what is left from before
    if (tooLarge(m)) {   // said, as no marks at all would be taken for a text without problems
      const message = tooLongMessage(m.getValueLength(), maxAnalysisLength);
      return monaco.editor.setModelMarkers(m, id, [{ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2, message, code: 'size', severity: monaco.MarkerSeverity.Info }]);
    }
    const severities = { error: S.Error, warning: S.Warning, hint: S.Hint };
    monaco.editor.setModelMarkers(m, id, diagnosticsOf(analysisOf(m)).map(d => ({
      ...range(m, d.begin, Math.max(d.end, d.begin + 1)), message: d.message, code: d.code, severity: severities[d.severity],
      tags: d.unnecessary ? [monaco.MarkerTag.Unnecessary] : undefined,
    })));
  };
  const watched = new Map<M.editor.ITextModel, M.IDisposable[]>();
  const watch = (m: M.editor.ITextModel) => { validate(m); watched.set(m, [m.onDidChangeContent(() => validate(m)), m.onDidChangeLanguage(() => validate(m))]); };
  const unwatch = (m: M.editor.ITextModel) => { watched.get(m)?.forEach(s => s.dispose()); watched.delete(m); };
  // Monaco keeps the markers of a model that is closed, unless it is one in memory
  const close = (m: M.editor.ITextModel) => { unwatch(m); monaco.editor.setModelMarkers(m, id, []); };
  monaco.editor.getModels().forEach(watch);
  subs.push(monaco.editor.onDidCreateModel(watch), monaco.editor.onWillDisposeModel(close));
  return {
    recolor: () => colorsChanged.fire(),
    outline: m => outlineOf(analysisOf(m)).map(({ kind, name, detail, nameBegin, nameEnd }) => ({ kind, name, detail, nameBegin, nameEnd })),
    dispose() {
      subs.forEach(s => s.dispose());
      [...watched.keys()].forEach(close);
    },
  };
}
