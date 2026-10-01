import {
  createConnection, TextDocuments, TextDocumentSyncKind,
  SemanticTokensBuilder, type SemanticTokensLegend,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { tokenize, tokenTypes } from './tokenizer';

const connection = createConnection();
const documents = new TextDocuments(TextDocument);

const legend: SemanticTokensLegend = { tokenTypes: [...tokenTypes], tokenModifiers: [] };

connection.onInitialize(() => ({
  capabilities: {
    textDocumentSync: TextDocumentSyncKind.Full,
    semanticTokensProvider: { legend, full: true },
  },
}));

connection.languages.semanticTokens.on(({ textDocument }) => {
  const builder = new SemanticTokensBuilder();
  const doc = documents.get(textDocument.uri);
  if (doc) for (const t of tokenize(doc.getText()))
    builder.push(t.line, t.start, t.length, tokenTypes.indexOf(t.type), 0);
  return builder.build();
});

documents.listen(connection);
connection.listen();
