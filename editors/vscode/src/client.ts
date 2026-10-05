import * as path from 'node:path';
import type { ExtensionContext } from 'vscode';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';

let client: LanguageClient;

export function activate(context: ExtensionContext) {
  const module = context.asAbsolutePath(path.join('out', 'server.js'));
  client = new LanguageClient(
    'xquery', 'BaseX Language Server',
    { run: { module, transport: TransportKind.ipc }, debug: { module, transport: TransportKind.ipc, options: { execArgv: ['--inspect=6009'] } } },
    { documentSelector: [{ language: 'xquery' }], synchronize: { configurationSection: 'basex' } },
  );
  return client.start();
}

export const deactivate = () => client?.stop();
