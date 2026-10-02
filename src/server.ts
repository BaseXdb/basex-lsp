import {
  createConnection, TextDocuments, TextDocumentSyncKind, DiagnosticSeverity, SymbolKind, FoldingRangeKind,
  SemanticTokensBuilder, type DocumentSymbol, type Position, type SemanticTokensLegend,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { analyze, tokenTypes, type Analysis, type Declaration, type Hint, type Occurrence } from './tokenizer.ts';
import { declarationOf, occurrenceAt, referencesOf } from './navigate.ts';
import { resolveHint } from './modules.ts';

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
  const at = declarationAt(textDocument.uri, position);
  return at ? locationOf(at.doc, at.occurrences[at.declaration]) : null;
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
