import {
  createConnection, TextDocuments, TextDocumentSyncKind, DiagnosticSeverity, SymbolKind, FoldingRangeKind,
  SemanticTokensBuilder, type DocumentSymbol, type Position, type SemanticTokensLegend,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { analyze, tokenTypes, type Analysis, type Declaration, type Hint, type Occurrence } from './tokenizer.ts';
import { declarationOf, occurrenceAt, referencesOf } from './navigate.ts';
import { readModule, resolveHint } from './modules.ts';
import { importedDeclaration } from './imports.ts';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const connection = createConnection();
const documents = new TextDocuments(TextDocument);

const legend: SemanticTokensLegend = { tokenTypes: [...tokenTypes], tokenModifiers: [] };

connection.onInitialize(() => ({
  capabilities: {
    textDocumentSync: TextDocumentSyncKind.Full,
    semanticTokensProvider: { legend, full: true },
    documentSymbolProvider: true,
    foldingRangeProvider: true,
    definitionProvider: true,
    referencesProvider: true,
    documentLinkProvider: {},
  },
}));

/** The analysis of each open document, for the version it was made for; all features share it. */
const analyses = new Map<string, { version: number; analysis: Analysis }>();

function analysisOf(doc: TextDocument): Analysis {
  let cached = analyses.get(doc.uri);
  if (cached?.version !== doc.version) {
    cached = { version: doc.version, analysis: analyze(doc.getText()) };
    analyses.set(doc.uri, cached);
  }
  return cached.analysis;
}

/** An analyzed module: the document the positions refer to, and its analysis. */
interface Module { doc: TextDocument; analysis: Analysis }

/** The modules read from files that are not open, with the state of the file they were made from. */
const files = new Map<string, { mtimeMs: number; size: number; module: Module }>();

const pathOf = (uri: string) => { try { return fileURLToPath(uri); } catch { return undefined; } };
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** The module of a file: its open document, which may have unsaved changes, or else the file itself. */
function loadModule(uri: string): Module | undefined {
  const path = pathOf(uri);
  if (path === undefined) return undefined;
  const open = documents.all().find(d => { const p = pathOf(d.uri); return p !== undefined && samePath(p, path); });
  if (open) return { doc: open, analysis: analysisOf(open) };
  try {
    const stat = statSync(path), cached = files.get(path);
    if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.module;
    const doc = TextDocument.create(uri, 'xquery', 0, readModule(path));
    const module = { doc, analysis: analyze(doc.getText()) };
    files.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, module });
    return module;
  } catch {
    return undefined;   // unreadable
  }
}

const rangeOf = (doc: TextDocument, begin: number, end: number) => ({ start: doc.positionAt(begin), end: doc.positionAt(end) });

connection.languages.semanticTokens.on(({ textDocument }) => {
  const builder = new SemanticTokensBuilder();
  const doc = documents.get(textDocument.uri);
  if (doc) for (const t of analysisOf(doc).tokens)
    builder.push(t.line, t.start, t.length, tokenTypes.indexOf(t.type), 0);
  return builder.build();
});

const symbolKinds: Record<Declaration['kind'], SymbolKind> = {
  function: SymbolKind.Function, variable: SymbolKind.Variable, namespace: SymbolKind.Namespace,
  module: SymbolKind.Module, option: SymbolKind.Property, type: SymbolKind.Struct,
};

connection.onDocumentSymbol(({ textDocument }): DocumentSymbol[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return [];
  return analysisOf(doc).declarations.map(d => ({
    name: d.name,
    detail: d.detail,
    kind: symbolKinds[d.kind],
    range: rangeOf(doc, d.begin, d.end),
    selectionRange: rangeOf(doc, d.nameBegin, d.nameEnd),
  }));
});

const locationOf = (doc: TextDocument, o: Occurrence) => ({ uri: doc.uri, range: rangeOf(doc, o.begin, o.end) });

/** The declaration of the variable, function or type at a position, with what is needed to locate it. */
function declarationAt(uri: string, position: Position) {
  const doc = documents.get(uri);
  if (!doc) return undefined;
  const { occurrences } = analysisOf(doc);
  const i = occurrenceAt(occurrences, doc.offsetAt(position));
  const declaration = i < 0 ? -1 : declarationOf(occurrences, i);
  return declaration < 0 ? undefined : { doc, occurrences, declaration };
}

/** The file that a location hint of a module import designates, if there is such a file. */
const moduleFile = (doc: TextDocument, hint: Hint) => resolveHint(hint.text, doc.uri, analysisOf(doc).baseUri);

connection.onDefinition(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const offset = doc.offsetAt(position);
  const hint = analysisOf(doc).hints.find(h => h.begin <= offset && offset <= h.end);   // on a location hint: open the module
  const file = hint && moduleFile(doc, hint);
  if (file) return { uri: file, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
  const analysis = analysisOf(doc), i = occurrenceAt(analysis.occurrences, offset);
  if (i < 0) return null;
  const declaration = declarationOf(analysis.occurrences, i);
  if (declaration >= 0) return locationOf(doc, analysis.occurrences[declaration]);
  const imported = importedDeclaration(analysis.occurrences[i], analysis, doc.uri, loadModule);   // not declared here
  return imported ? locationOf(imported.module.doc, imported.occurrence) : null;
});

connection.onDocumentLinks(({ textDocument }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return [];
  return analysisOf(doc).hints.flatMap(h => {
    const target = moduleFile(doc, h);
    return target ? [{ range: rangeOf(doc, h.begin, h.end), target, tooltip: 'Open module' }] : [];
  });
});

connection.onReferences(({ textDocument, position, context }) => {
  const at = declarationAt(textDocument.uri, position);
  return at ? referencesOf(at.occurrences, at.declaration, context.includeDeclaration).map(i => locationOf(at.doc, at.occurrences[i])) : [];
});

connection.onFoldingRanges(({ textDocument }) => {
  const doc = documents.get(textDocument.uri);
  return doc ? analysisOf(doc).folds.map(f => ({ ...f, kind: f.kind === 'comment' ? FoldingRangeKind.Comment : undefined })) : [];
});

documents.onDidChangeContent(({ document }) => {   // also fires when a document is opened
  connection.sendDiagnostics({
    uri: document.uri,
    version: document.version,
    diagnostics: analysisOf(document).errors.map(e => ({
      range: rangeOf(document, e.begin, e.end),
      message: e.message,
      severity: DiagnosticSeverity.Error,
      code: 'XPST0003',   // static error: syntax error
      source: 'xquery',
    })),
  });
});

documents.onDidClose(({ document }) => {
  analyses.delete(document.uri);
  connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

documents.listen(connection);
connection.listen();
