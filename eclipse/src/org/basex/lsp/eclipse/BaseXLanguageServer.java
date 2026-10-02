package org.basex.lsp.eclipse;

import java.io.IOException;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.file.Path;
import java.util.List;

import org.eclipse.core.runtime.FileLocator;
import org.eclipse.lsp4e.server.ProcessStreamConnectionProvider;

/** Launches the bundled server over standard input and output. */
public final class BaseXLanguageServer extends ProcessStreamConnectionProvider {
  @Override
  public void start() throws IOException {
    URL resource = getClass().getResource("/server/server.js");
    if (resource == null) throw new IOException("Bundled BaseX language server is missing");

    final Path script;
    try {
      script = Path.of(FileLocator.toFileURL(resource).toURI());
    } catch (URISyntaxException | IllegalArgumentException e) {
      throw new IOException("Cannot locate the bundled BaseX language server", e);
    }

    String node = System.getenv("BASEX_LSP_NODE");
    if (node == null || node.isBlank()) node = "node";
    setCommands(List.of(node, script.toString(), "--stdio"));
    super.start();
  }
}
