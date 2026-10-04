(:~
 : Extracts the signatures of the built-in functions from the internal data structures of BaseX (via Java calls), and the
 : links to their documentation, and writes the TypeScript module src/builtins.ts. Run with `npm run builtins`; the
 : command `basex` must be on the PATH. Derived from extract-functions.xq of codemirror-lang-xquery.
 :)

declare namespace functions = "java:org.basex.query.func.Functions";
declare namespace q-nm-map = "java:org.basex.query.util.hash.QNmMap";
declare namespace func-definition = "java:org.basex.query.func.FuncDefinition";
declare namespace list-type = "java:org.basex.query.value.type.ListType";
declare namespace basic-type = "java:org.basex.query.value.type.BasicType";
declare namespace object = "java:java.lang.Object";
declare namespace array-iterator = "java:org.basex.util.ArrayIterator";
declare namespace xhtml = "http://www.w3.org/1999/xhtml";

declare variable $VERSION := db:system()//version/string();
declare variable $DOC-BASE-URL := 'https://docs.basex.org/' || substring-before($VERSION, '.');
declare variable $HOST := replace($DOC-BASE-URL, '^([a-z]+://[^/]+).*$', '$1');
declare variable $XS := 'http://www.w3.org/2001/XMLSchema';

declare function local:fetch($url) {
  try { parse-html(fetch:text($url)) } catch * { () }
};

declare function local:resolve($href) {
  let $url :=
    if (matches($href, '^[a-z][a-z0-9+.-]*://')) then $href
    else if (starts-with($href, '/'))            then $HOST || $href
    else                                              $DOC-BASE-URL || '/' || $href
  return replace($url, '[#?].*$', '')
};

(: URLs of the documentation pages that are linked from a page :)
declare function local:page-urls($doc) {
  distinct-values(
    for $href in $doc//xhtml:a/@href/string()
    let $url  := local:resolve($href)
    let $path := substring-after($url, $HOST || '/')
    where starts-with($url, $HOST || '/') and matches($path, '^[^/.]+/[^/.]+$')
    return $url
  )
};

(: function name -> link on one page, relative to the documentation :)
declare function local:doc-links($page, $doc) {
  for $code in $doc//xhtml:h3/xhtml:a[starts-with(@href, '#')]/xhtml:code
  let $name := normalize-space($code)
  where matches($name, '^[a-z][a-z0-9-]*:[A-Za-z0-9_.-]+$')
  return map { $name : $page || string($code/../@href) }
};

declare function local:entry($name as xs:string, $params, $required, $variadic, $returns, $docs) {
  map:merge((
    map {
      'name': $name,
      'params': array { $params },
      'required': $required,
      'returns': $returns
    },
    if ($variadic) then map { 'variadic': true() } else (),
    if (exists($docs($name))) then map { 'doc': $docs($name) }
    else if (starts-with($name, 'xs:')) then () else message('Function not documented: ' || $name)
  ))
};

let $_ := message('Extracting function signatures from BaseX ' || $VERSION)
let $functions :=
  let $it := q-nm-map:values(functions:BUILT_IN())
  for $i in (1 to 10000)
  while array-iterator:has-next($it)
  return array-iterator:next($it)
let $constructor-names :=
  for $type in (list-type:values(), basic-type:values()["" ne `{basic-type:parent(.)}`])
  let $name := object:to-string($type)
  where starts-with($name, 'xs') and not($name = ('xs:NOTATION', 'xs:anyAtomicType'))
  return $name
let $docs :=
  let $_ := message('Extracting documentation links from ' || $DOC-BASE-URL)
  let $toc := local:fetch($DOC-BASE-URL || '/Table_of_Contents')
  return map:merge(
    for $url in local:page-urls($toc)
    let $page := substring-after(substring-after($url, $HOST || '/'), '/')
    let $doc := local:fetch($url)
    where exists($doc)
    return local:doc-links($page, $doc),
    map { 'duplicates': 'use-last' }
  )
let $entries := (
  for $def in $functions
  let $qname := func-definition:name($def)
  let $min-max := func-definition:min-max(func-definition:param-string($def))
  let $types := func-definition:types($def)
  let $names := func-definition:params($def) ! string(.)
  return local:entry(
    string($qname),
    for $name at $i in $names return [ $name, string($types[$i]()) ],
    $min-max[1], func-definition:variadic($def), string(func-definition:seqType($def)), $docs
  ),
  for $name in $constructor-names
  return local:entry($name, ([ 'value', 'xs:anyAtomicType?' ]), 0, false(), $name || '?', $docs)
)
let $namespaces := map:merge((
  $functions ! (let $qname := func-definition:name(.) return map { prefix-from-QName($qname): namespace-uri-from-QName($qname) }),
  map { 'xs': $XS }
), map { 'duplicates': 'use-first' })
let $sorted := sort($entries, (), function($e) { $e?name })
return
  'export interface Builtin {&#xA;' ||
  '  name: string;   // the name with its customary prefix, as in the documentation&#xA;' ||
  '  params: [string, string][];   // name and type of each parameter&#xA;' ||
  '  required: number;   // the number of required parameters&#xA;' ||
  '  variadic?: boolean;   // the last parameter may be repeated&#xA;' ||
  '  returns: string;&#xA;' ||
  '  doc?: string;   // the path of the documentation page, relative to DOC_BASE_URL&#xA;' ||
  '}&#xA;&#xA;' ||
  '// Generated by scripts/extract-functions.xq from BaseX ' || $VERSION || '. Do not edit.&#xA;' ||
  'export const DOC_BASE_URL = "' || $DOC-BASE-URL || '";&#xA;&#xA;' ||
  '/** The namespace URI of each prefix of the names. */&#xA;' ||
  'export const NAMESPACES: Record<string, string> = ' ||
  serialize($namespaces, map { 'method': 'json', 'indent': false(), 'escape-solidus': false() }) || ';&#xA;&#xA;' ||
  'export const BUILTINS: Builtin[] = [&#xA;  ' ||
  string-join($sorted ! serialize(., map { 'method': 'json', 'indent': false(), 'escape-solidus': false() }), ',&#xA;  ') ||
  '&#xA;];&#xA;'
