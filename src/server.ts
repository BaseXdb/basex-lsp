import {
  createConnection, TextDocuments, TextDocumentSyncKind, DiagnosticSeverity, SymbolKind, FoldingRangeKind,
  SemanticTokensBuilder, MarkupKind, type DocumentSymbol, type Position, type SemanticTokensLegend,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { analyze } from './analysis.ts';
import { tokenTypes, type Analysis, type Declaration, type Import, type Literal, type Occurrence } from './model.ts';
import { declarationOf, occurrenceAt, referencesOf } from './navigate.ts';
import { moduleProblems, readModule, resolveSite, sites } from './modules.ts';
import { importedDeclaration } from './imports.ts';
import { builtinFor, documentationOf, signatureOf } from './functions.ts';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const connection = createConnection();
const documents = new TextDocuments(TextDocument);

const legend: SemanticTokensLegend = { tokenTypes: [...tokenTypes], tokenModifiers: [] };

/**
 * The repository of BaseX to look for modules in, if it is configured: the setting `basex.repository`, or else the
 * environment variable BASEX_REPOPATH. Without it, the repository is determined from the document (see `repositories`).
 */
let repository: string | undefined = process.env.BASEX_REPOPATH || undefined;
let configurable = false;   // whether the client can be asked for settings

connection.onInitialize(params => {
  configurable = !!params.capabilities.workspace?.configuration;
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Full,
      semanticTokensProvider: { legend, full: true },
      documentSymbolProvider: true,
      foldingRangeProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      documentLinkProvider: {},
    },
  };
});

async function loadSettings() {
  if (!configurable) return;
  try {
    const settings = await connection.workspace.getConfiguration('basex');
    repository = settings?.repository || process.env.BASEX_REPOPATH || undefined;
  } catch {
    // keep what there is
  }
  documents.all().forEach(validate);   // which modules are found depends on the repository
}

connection.onInitialized(loadSettings);
connection.onDidChangeConfiguration(loadSettings);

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

/** The module file that a site of an import designates, if there is such a file: a location hint, or else the namespace. */
const moduleFile = (doc: TextDocument, imported: Import, site: Literal) => resolveSite(imported, site, doc.uri, analysisOf(doc).baseUri, repository);

connection.onDefinition(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const offset = doc.offsetAt(position);
  const analysis = analysisOf(doc);
  for (const imported of analysis.imports) {   // on a location hint, or on the namespace of an import without: open the module
    const site = sites(imported).find(s => s.begin <= offset && offset <= s.end);
    const file = site && moduleFile(doc, imported, site);
    if (file) return { uri: file, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
  }
  const i = occurrenceAt(analysis.occurrences, offset);
  if (i < 0) return null;
  const declaration = declarationOf(analysis.occurrences, i);
  if (declaration >= 0) return locationOf(doc, analysis.occurrences[declaration]);
  const imported = importedDeclaration(analysis.occurrences[i], analysis, doc.uri, loadModule, repository);   // not declared here
  return imported ? locationOf(imported.module.doc, imported.occurrence) : null;
});

/** The declaration in a module that is declared at a name occurrence. */
const declarationAtName = (analysis: Analysis, o: Occurrence) => analysis.declarations.find(d => d.nameBegin === o.begin);

connection.onHover(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const analysis = analysisOf(doc), { occurrences } = analysis;
  const i = occurrenceAt(occurrences, doc.offsetAt(position));
  if (i < 0 || occurrences[i].kind !== 'function') return null;
  const use = occurrences[i], range = rangeOf(doc, use.begin, use.end);
  const declaration = declarationOf(occurrences, i);
  let text: string | undefined, link: string | undefined;
  if (declaration >= 0) {
    const d = declarationAtName(analysis, occurrences[declaration]);
    if (d) text = d.name + (d.detail ?? '');
  } else {
    const imported = importedDeclaration(use, analysis, doc.uri, loadModule, repository);
    const d = imported && declarationAtName(imported.module.analysis, imported.occurrence);
    if (d) text = d.name + (d.detail ?? '');
    else {
      const builtin = builtinFor(use, analysis.names);
      if (builtin) { text = signatureOf(builtin); const url = documentationOf(builtin); if (url) link = `[Documentation](${url})`; }
    }
  }
  if (text === undefined) return null;
  return { range, contents: { kind: MarkupKind.Markdown, value: ['```xquery', text, '```', ...(link ? [link] : [])].join('\n') } };
});

connection.onDocumentLinks(({ textDocument }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return [];
  return analysisOf(doc).imports.flatMap(imported => sites(imported).flatMap(site => {
    const target = moduleFile(doc, imported, site);
    return target ? [{ range: rangeOf(doc, site.begin, site.end), target, tooltip: 'Open module' }] : [];
  }));
});

connection.onReferences(({ textDocument, position, context }) => {
  const at = declarationAt(textDocument.uri, position);
  return at ? referencesOf(at.occurrences, at.declaration, context.includeDeclaration).map(i => locationOf(at.doc, at.occurrences[i])) : [];
});

connection.onFoldingRanges(({ textDocument }) => {
  const doc = documents.get(textDocument.uri);
  return doc ? analysisOf(doc).folds.map(f => ({ ...f, kind: f.kind === 'comment' ? FoldingRangeKind.Comment : undefined })) : [];
});

function validate(document: TextDocument) {
  const analysis = analysisOf(document);
  connection.sendDiagnostics({
    uri: document.uri,
    version: document.version,
    diagnostics: [
      ...analysis.errors.map(e => ({
        range: rangeOf(document, e.begin, e.end),
        message: e.message,
        // an ambiguity is a limitation of the grammar, and no reason to call the text wrong
        severity: e.ambiguous ? DiagnosticSeverity.Hint : DiagnosticSeverity.Error,
        code: e.ambiguous ? 'ambiguous-input' : 'XPST0003',   // static error: syntax error
        source: 'xquery',
      })),
      ...moduleProblems(analysis.imports, document.uri, analysis.baseUri, repository).map(p => ({
        range: rangeOf(document, p.begin, p.end),
        message: p.text,
        severity: p.severity === 'error' ? DiagnosticSeverity.Error : DiagnosticSeverity.Warning,
        code: 'XQST0059',   // static error: no module found for an import
        source: 'xquery',
      })),
    ],
  });
}

documents.onDidChangeContent(({ document }) => validate(document));   // also fires when a document is opened

documents.onDidClose(({ document }) => {
  analyses.delete(document.uri);
  connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
});

documents.listen(connection);
connection.listen();
