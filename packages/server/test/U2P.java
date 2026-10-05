import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** BaseX's Strings.uri2path, copied from the source with TokenBuilder replaced by StringBuilder. Prints a JSON array of [uri, path]: java test/U2P.java > test/uri2path.json */
public class U2P {
  static String uri2path(final String uri) {
    String path = uri;
    try {
      final URI u = new URI(uri);
      final StringBuilder tb = new StringBuilder();
      if(u.isOpaque()) {
        tb.append(u.getScheme()).append('/').append(u.getSchemeSpecificPart().replace(':', '/'));
      } else {
        final String auth = u.getAuthority();
        if(auth != null) {
          final String[] comp = auth.split("\\.", -1);
          for(int c = comp.length - 1; c >= 0; c--) tb.append('/').append(comp[c]);
        }
        final String p = u.getPath();
        tb.append(p == null || p.isEmpty() ? "/" : p.replace('.', '/'));
      }
      path = tb.toString();
    } catch(final URISyntaxException ignore) { }
    path = path.replaceAll("[^\\w.-/]+", "-").replaceAll("//+", "/");
    if(path.endsWith("/")) path += "index";
    if(path.startsWith("/")) path = path.substring(1);
    return path;
  }

  static String json(String s) {
    final StringBuilder sb = new StringBuilder("\"");
    for(char c : s.toCharArray()) {
      if(c == '"' || c == '\\') sb.append('\\').append(c);
      else if(c < 32 || c > 126) sb.append(String.format("\\u%04x", (int) c));
      else sb.append(c);
    }
    return sb.append('"').toString();
  }

  public static void main(String[] args) {
    final String[] uris = {
      "http://basex.org/modules/foo", "http://example.com/a.b/c", "http://example.com/", "http://example.com", "http://host:8080/m",
      "urn:x:y", "urn:isbn:0-12", "http://example.com/a b", "http://example.com/\u00fc", "",
      "urn:a--b", "urn:a-b", "http://example.com/a--b", "http://example.com/a%20b", "http://example.com/a%C3%BCb", "urn:a%20b",
      "http://user@example.com/x", "HTTP://Example.COM/X", "http://example.com/a+b", "http://example.com/a_b/c-d", "urn:a:b:", "urn:a=b",
      "http://example.com/a?q=1#f", "mailto:me@example.com", "file:///x/y", "java:org.Foo", "http://[::1]/x", "http://example.com//a///b",
      "a/b.c", "/a/b", "http://ex-ample.com/m",
      "http://example.com/a%2Fb", "http://example.com/a%zz", "http://example.com/a%2", "urn:a%2Fb", "mailto:me@example.com?subject=x",
      "mailto:me@example.com#frag", "urn:x:y#frag", "http://example.com/a.b#frag", "http://example.com:80/", "http://example.com./x",
      "http://.example.com/x", "http://a.b.c.d/e/f.g/", "//example.com/x", "//example.com", "x:", "x:/", "x:/y", ":x", "urn::", "urn:a b",
      "http://example.com/<x>", "http://example.com/a|b", "http://example.com/\u00e4\u00f6\u00fc", "http://\u00fcber.example.com/x",
      "http://example.com/a%C3", "http://example.com/%E2%82%AC", "http://example.com/a;b=c", "http://example.com/a,b", "http://example.com/a(b)",
      "http://example.com/~user", "http://example.com/a!b", "http://example.com/a$b", "http://example.com/a'b", "http://example.com/a*b",
      "urn:uuid:6e8bc430-9c3a-11d9-9669-0800200c9a66", "tag:example.com,2020:foo", "http://localhost/modules", "http://localhost:8984/m.xqm",
      "https://example.com/a/b/", "ftp://u:p@host.example.org:21/dir/file.txt", "jar:file:/x.jar!/y", "http://a/b/../c", "http://a/./b"
    };
    final StringBuilder out = new StringBuilder("[\n");
    for(int i = 0; i < uris.length; i++) {
      out.append("  [").append(json(uris[i])).append(", ").append(json(uri2path(uris[i]))).append(']').append(i < uris.length - 1 ? ",\n" : "\n");
    }
    System.out.print(out.append("]\n"));
  }
}
