import {
  createConnection, TextDocuments, TextDocumentSyncKind, DiagnosticSeverity, DiagnosticTag, SymbolKind, FoldingRangeKind,
  SemanticTokensBuilder, ResponseError, LSPErrorCodes, MarkupKind, CompletionItemKind, InsertTextFormat, type DocumentSymbol, type Position, type SemanticTokensLegend,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  analyze, tokenTypes, declarationOf, occurrenceAt, referencesOf, hoverAt, signatureHelpAt, incompleteCallAt, maskedOf, completionsAt, renameAt, renameTarget, matchingTagsAt,
  type Analysis, type Declaration, type Definition, type Import, type Literal, type Occurrence,
} from '@basex/core';
import { moduleProblems, readModule, resolveSite, sites } from './modules.ts';
import { importedDeclaration, importedProblems } from './imports.ts';
import { snippetOf } from './snippet.ts';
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
let refreshableTokens = false;   // whether the client can be told that the semantic tokens of all documents are to be fetched again
let markdownSignatures = false;   // whether the client renders the documentation of a signature as Markdown
let wrapSignatures = true;   // whether a long signature may have one parameter per line: not where the label is shown without line breaks

connection.onInitialize(params => {
  configurable = !!params.capabilities.workspace?.configuration;
  refreshableTokens = !!params.capabilities.workspace?.semanticTokens?.refreshSupport;
  // without the format, a client takes plain text only
  markdownSignatures = !!params.capabilities.textDocument?.signatureHelp?.signatureInformation?.documentationFormat?.includes(MarkupKind.Markdown);
  // VS Code, and the editors that are based on it or on Monaco, show the label of a signature as plain text
  wrapSignatures = !/visual studio code|code - oss|vscodium|cursor|windsurf|theia|monaco/i.test(params.clientInfo?.name ?? '');
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Full,
      semanticTokensProvider: { legend, full: true },
      documentSymbolProvider: true,
      foldingRangeProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentHighlightProvider: true,
      renameProvider: params.capabilities.textDocument?.rename?.prepareSupport ? { prepareProvider: true } : true,
      hoverProvider: true,
      completionProvider: { triggerCharacters: ['$', ':', '/', '@', '<'] },
      signatureHelpProvider: { triggerCharacters: ['(', ','], retriggerCharacters: [','] },
      documentLinkProvider: {},
    },
  };
});

/** The severity of the diagnostics of unused code, by the setting `basex.unusedCode.severity`: a hint is not listed in the Problems view of VS Code. */
const UNUSED_SEVERITIES = { hint: DiagnosticSeverity.Hint, information: DiagnosticSeverity.Information, warning: DiagnosticSeverity.Warning };
let unusedSeverity: DiagnosticSeverity = UNUSED_SEVERITIES.hint;

/**
 * The longest document, in characters, that is analyzed (the setting `basex.maxAnalysisLength`; 0 for no limit): the analysis is made again
 * at every change, and takes about 0.4 s for 975,000 characters. A longer document has no tokens, marks or completion, and one information.
 */
const DEFAULT_MAX_ANALYSIS = 1_000_000;
let maxAnalysisLength = DEFAULT_MAX_ANALYSIS;
const tooLarge = (doc: TextDocument) => maxAnalysisLength > 0 && doc.getText().length > maxAnalysisLength;

async function loadSettings() {
  if (!configurable) return;
  const before = maxAnalysisLength;
  try {
    const settings = await connection.workspace.getConfiguration('basex');
    repository = settings?.repository || process.env.BASEX_REPOPATH || undefined;
    const max = Number(settings?.maxAnalysisLength ?? DEFAULT_MAX_ANALYSIS);
    maxAnalysisLength = Number.isFinite(max) && max >= 0 ? max : DEFAULT_MAX_ANALYSIS;
    unusedSeverity = UNUSED_SEVERITIES[settings?.unusedCode?.severity as keyof typeof UNUSED_SEVERITIES] ?? UNUSED_SEVERITIES.hint;
  } catch {
    // keep what there is
  }
  documents.all().forEach(validate);   // which modules are found depends on the repository, and how unused code is marked on the severity
  // the colours of the open documents depend on the limit: the client has them again, without an edit that makes it ask
  if (maxAnalysisLength !== before && refreshableTokens) connection.languages.semanticTokens.refresh();
}

connection.onInitialized(loadSettings);
connection.onDidChangeConfiguration(loadSettings);

/** The analysis of each open document, for the version it was made for; all features share it. */
const analyses = new Map<string, { version: number; limit: number; analysis: Analysis }>();
let nothing: Analysis | undefined;   // the analysis of a document that is too long: it has nothing to say

function analysisOf(doc: TextDocument): Analysis {
  let cached = analyses.get(doc.uri);
  if (cached?.version !== doc.version || cached.limit !== maxAnalysisLength) {   // the limit may have changed
    cached = { version: doc.version, limit: maxAnalysisLength, analysis: tooLarge(doc) ? (nothing ??= analyze('')) : analyze(doc.getText()) };
    analyses.set(doc.uri, cached);
  }
  return cached.analysis;
}

/** An analyzed module: the document the positions refer to, and its analysis. */
interface Module { doc: TextDocument; analysis: Analysis }

/** The modules read from files that are not open, with the state of the file they were made from. */
const files = new Map<string, { mtimeMs: number; size: number; module: Module; skipped: boolean }>();

const pathOf = (uri: string) => { try { return fileURLToPath(uri); } catch { return undefined; } };
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** The module of a file: its open document, which may have unsaved changes, or else the file itself; none if it is too long to be analyzed, as it would seem to have nothing in it. */
function loadModule(uri: string): Module | undefined {
  const path = pathOf(uri);
  if (path === undefined) return undefined;
  const open = documents.all().find(d => { const p = pathOf(d.uri); return p !== undefined && samePath(p, path); });
  if (open) return tooLarge(open) ? undefined : { doc: open, analysis: analysisOf(open) };
  try {
    const stat = statSync(path), cached = files.get(path);
    if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.skipped === tooLarge(cached.module.doc)) return cached.skipped ? undefined : cached.module;
    const doc = TextDocument.create(uri, 'xquery', 0, readModule(path)), skipped = tooLarge(doc);
    const module = { doc, analysis: skipped ? (nothing ??= analyze('')) : analyze(doc.getText()) };
    files.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, module, skipped });
    return skipped ? undefined : module;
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

const kinds = { variable: CompletionItemKind.Variable, function: CompletionItemKind.Function, keyword: CompletionItemKind.Keyword, class: CompletionItemKind.Class, property: CompletionItemKind.Property };

const symbolKinds: Record<Declaration['kind'], SymbolKind> = {
  function: SymbolKind.Function, variable: SymbolKind.Variable, namespace: SymbolKind.Namespace,
  module: SymbolKind.Module, option: SymbolKind.Property, type: SymbolKind.Struct,
};

connection.onDocumentSymbol(({ textDocument }): DocumentSymbol[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return [];
  return analysisOf(doc).declarations.filter(d => !d.implicit).map(d => ({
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
  if (i < 0) {   // a call that is being typed has no use yet
    const call = incompleteCallAt(doc.getText(), analysis, offset);
    if (!call) return null;
    if (call.declaration >= 0) return locationOf(doc, analysis.occurrences[call.declaration]);
    const imported = importedDeclaration(call.use, analysis, doc.uri, loadModule, repository);
    return imported ? locationOf(imported.module.doc, imported.occurrence) : null;
  }
  const declaration = declarationOf(analysis.occurrences, i);
  if (declaration >= 0) return locationOf(doc, analysis.occurrences[declaration]);
  const imported = importedDeclaration(analysis.occurrences[i], analysis, doc.uri, loadModule, repository);   // not declared here
  return imported ? locationOf(imported.module.doc, imported.occurrence) : null;
});

/** The declaration of a function in another module, with the name of the module and the line, for hover and signature help. */
const importedDeclarationOf = (doc: TextDocument, analysis: Analysis) => (use: Occurrence) => {
  const imported = importedDeclaration(use, analysis, doc.uri, loadModule, repository);
  const declaration = imported && imported.module.analysis.declarations.find(d => d.nameBegin === imported.occurrence.begin && d.kind === 'function');
  if (!imported || !declaration) return undefined;
  return {
    declaration,
    module: decodeURIComponent(imported.uri.slice(imported.uri.lastIndexOf('/') + 1)),
    line: imported.module.doc.positionAt(imported.occurrence.begin).line + 1,
  };
};

/** Where a function is defined, in the place of the link to the documentation of a built-in function: the line, and for an import also its module. */
const definitionLine = (doc: TextDocument, d: Definition) => 'begin' in d ? `Definition: line ${doc.positionAt(d.begin).line + 1}` : `Definition: ${d.module}, line ${d.line}`;

connection.onHover(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const analysis = analysisOf(doc);
  const hover = hoverAt(analysis, doc.offsetAt(position), importedDeclarationOf(doc, analysis));
  if (!hover) return null;
  const note = hover.documentation ? [`[Documentation](${hover.documentation})`] : hover.definition ? [definitionLine(doc, hover.definition)] : [];
  return { range: rangeOf(doc, hover.begin, hover.end), contents: { kind: MarkupKind.Markdown, value: ['```xquery', hover.signature, '```', ...note].join('\n') } };
});

connection.onCompletion(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  if (tooLarge(doc)) return null;
  const analysis = analysisOf(doc), offset = doc.offsetAt(position);
  const found = completionsAt(doc.getText(), analysis, maskedOf(analysis), offset);
  if (!found) return null;
  const range = rangeOf(doc, found.begin, offset);
  return found.items.map(i => {
    const snippet = snippetOf(i);
    const note = i.documentation ? [`[Documentation](${i.documentation})`] : i.definition ? [definitionLine(doc, i.definition)] : [];
    return {
      label: i.label, kind: kinds[i.kind], sortText: i.sort,
      documentation: i.signature ? { kind: MarkupKind.Markdown, value: ['```xquery', i.signature, '```', ...note].join('\n') } : undefined,
      insertTextFormat: snippet ? InsertTextFormat.Snippet : InsertTextFormat.PlainText,
      textEdit: { range, newText: snippet ?? i.insert },
    };
  });
});

connection.onSignatureHelp(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  if (tooLarge(doc)) return null;
  const analysis = analysisOf(doc);
  const help = signatureHelpAt(doc.getText(), analysis, doc.offsetAt(position), { wrap: wrapSignatures, imported: importedDeclarationOf(doc, analysis) });
  if (!help) return null;
  const url = help.documentation;
  // the documentation of a built-in function is a link where the client renders Markdown, and else text with the URL
  const note = url ? (markdownSignatures ? `[Documentation](${url})` : `Documentation: ${url}`) : help.definition ? definitionLine(doc, help.definition) : undefined;
  return {
    signatures: [{
      label: help.label, parameters: help.parameters.map(p => ({ label: p })),
      ...(note ? { documentation: markdownSignatures ? { kind: MarkupKind.Markdown, value: note } : note } : {}),
    }],
    activeSignature: 0, activeParameter: help.active,
  };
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

connection.onPrepareRename(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  const target = doc && renameTarget(analysisOf(doc), doc.offsetAt(position));
  return target ? { range: rangeOf(doc, target.begin, target.end), placeholder: target.name } : null;
});

connection.onRenameRequest(({ textDocument, position, newName }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const renamed = renameAt(analysisOf(doc), doc.offsetAt(position), newName);
  if (!renamed) throw new ResponseError(LSPErrorCodes.RequestFailed, 'Only variables, functions and types that this module declares can be renamed.');
  if ('error' in renamed) throw new ResponseError(LSPErrorCodes.RequestFailed, renamed.error);
  return { changes: { [doc.uri]: renamed.edits.map(e => ({ range: rangeOf(doc, e.begin, e.end), newText: newName })) } };
});

/** The names in the start tag and the end tag of an element, when the cursor is on one of them; else the client marks the word. */
connection.onDocumentHighlight(({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const tags = matchingTagsAt(analysisOf(doc), doc.offsetAt(position));
  return tags.length ? tags.map(([begin, end]) => ({ range: rangeOf(doc, begin, end) })) : null;
});

connection.onFoldingRanges(({ textDocument }) => {
  const doc = documents.get(textDocument.uri);
  return doc ? analysisOf(doc).folds.map(f => ({ ...f, kind: f.kind === 'comment' ? FoldingRangeKind.Comment : undefined })) : [];
});

function validate(document: TextDocument) {
  const analysis = analysisOf(document);
  if (tooLarge(document)) {   // nothing is analyzed: this is said, as no marks at all would be taken for a text without problems
    connection.sendDiagnostics({
      uri: document.uri, version: document.version,
      diagnostics: [{
        range: rangeOf(document, 0, Math.min(1, document.getText().length)), severity: DiagnosticSeverity.Information, code: 'size', source: 'xquery',
        message: `The document has ${document.getText().length} characters, more than the ${maxAnalysisLength} that are analyzed (the setting basex.maxAnalysisLength): no colours, marks or completion.`,
      }],
    });
    return;
  }
  connection.sendDiagnostics({
    uri: document.uri,
    version: document.version,
    diagnostics: [
      ...analysis.errors.map(e => ({
        range: rangeOf(document, e.begin, e.end),
        message: e.message,
        severity: DiagnosticSeverity.Error,
        code: e.code ?? 'XPST0003',   // static error: syntax error
        source: 'xquery',
      })),
      ...[...analysis.problems, ...importedProblems(analysis, document.uri, loadModule, repository)].map(p => ({
        range: rangeOf(document, p.begin, p.end),
        message: p.message,
        severity: DiagnosticSeverity.Error,
        code: p.code,   // the static error of XQuery, as BaseX would report it
        source: 'xquery',
      })),
      ...analysis.warnings.map(w => ({
        range: rangeOf(document, w.begin, w.end),
        message: w.message,
        severity: w.unnecessary ? unusedSeverity : w.severity === 'hint' ? DiagnosticSeverity.Hint : DiagnosticSeverity.Warning,
        tags: w.unnecessary ? [DiagnosticTag.Unnecessary] : undefined,
        code: w.code,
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
