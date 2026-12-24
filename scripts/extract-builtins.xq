(:~
 : Extracts the signatures of the built-in functions and the names of the built-in schema and record types from the internal data
 : structures of BaseX (via Java calls), and the links to the documentation of the functions, and writes the TypeScript
 : module src/builtins.ts. The links refer to the documentation of
 : the major version of BaseX; other than a release, BaseX takes that of the next one, if it exists. Run with `npm run builtins`; the
 : command `basex` must be on the PATH. Derived from extract-functions.xq of codemirror-lang-xquery.
 :)

declare namespace functions = "java:org.basex.query.func.Functions";
declare namespace q-nm-map = "java:org.basex.query.util.hash.QNmMap";
declare namespace func-definition = "java:org.basex.query.func.FuncDefinition";
declare namespace records = "java:org.basex.query.func.Records";
declare namespace record-type = "java:org.basex.query.value.type.RecordType";
declare namespace list-type = "java:org.basex.query.value.type.ListType";
declare namespace basic-type = "java:org.basex.query.value.type.BasicType";
declare namespace object = "java:java.lang.Object";
declare namespace array-iterator = "java:org.basex.util.ArrayIterator";
declare namespace xhtml = "http://www.w3.org/1999/xhtml";

declare variable $VERSION := db:system()//version/string();
declare variable $HOST := 'https://docs.basex.org';
declare variable $DOC-BASE-URL :=
  let $major := xs:integer(substring-before($VERSION, '.'))
  (: only the version of a release is a plain number; others read like '13.3 beta b8c0164' or '13.1 RC1' :)
  let $next := not(matches($VERSION, '^[0-9.]+$')) and local:documented($major + 1)
  return $HOST || '/' || (if ($next) then $major + 1 else $major);
declare variable $XS := 'http://www.w3.org/2001/XMLSchema';

(: whether a version has documentation of its own; an unknown one is redirected to the current one :)
declare function local:documented($version) {
  http:send-request(
    <http:request method='head' follow-redirect='false'/>,
    $HOST || '/' || $version || '/Table_of_Contents'
  )[1]/@status = '200'
};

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

(: the code of the static error of a query, or an empty string :)
declare function local:error($query) {
  try { void(xquery:parse($query)), '' } catch * { string(local-name-from-QName($err:code)) }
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
(: the types of XML Schema, and where BaseX accepts them: as item type, and as target of a cast :)
let $schema-types := map:merge(
  for $type in (basic-type:values(), list-type:values())
  let $name := object:to-string($type)
  where starts-with($name, 'xs:')
  return map { substring-after($name, 'xs:'): map {
    'item': local:error(`() instance of { $name }?`) = '',
    'cast': local:error(`"" cast as { $name }`)
  } },
  map { 'duplicates': 'use-first' }
)
(: each type that can be cast to has a constructor function :)
let $constructor-names := map:keys($schema-types)[$schema-types(.)?cast = ''] ! ('xs:' || .)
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
let $record-types := sort(
  for $record in records:values()
  let $name := record-type:name(records:get($record))
  return `Q{{{ namespace-uri-from-QName($name) }}}{ local-name-from-QName($name) }` => substring(2)
)
return
  'export interface Builtin {&#xA;' ||
  '  name: string;   // the name with its customary prefix, as in the documentation&#xA;' ||
  '  params: [string, string][];   // name and type of each parameter&#xA;' ||
  '  required: number;   // the number of required parameters&#xA;' ||
  '  variadic?: boolean;   // the last parameter may be repeated&#xA;' ||
  '  returns: string;&#xA;' ||
  '  doc?: string;   // the path of the documentation page, relative to DOC_BASE_URL&#xA;' ||
  '}&#xA;&#xA;' ||
  '// Generated by scripts/extract-builtins.xq from BaseX ' || $VERSION || '. Do not edit.&#xA;' ||
  'export const DOC_BASE_URL = "' || $DOC-BASE-URL || '";&#xA;&#xA;' ||
  '/** The namespace URI of each prefix of the names. */&#xA;' ||
  'export const NAMESPACES: Record<string, string> = ' ||
  serialize($namespaces, map { 'method': 'json', 'indent': false(), 'escape-solidus': false() }) || ';&#xA;&#xA;' ||
  '/** The types of the XML Schema namespace, by local name: whether each is an item type, and the code of the error of a cast to it. */&#xA;' ||
  'export const SCHEMA_TYPES: Record<string, { item: boolean; cast: string }> = {&#xA;  ' ||
  string-join(map:for-each($schema-types, fn($name, $type) {
    serialize($name, map { 'method': 'json' }) || ':' || serialize($type, map { 'method': 'json', 'indent': false() })
  }), ',&#xA;  ') ||
  '&#xA;};&#xA;&#xA;' ||
  '/** The built-in record types, each as `{namespace URI}local name`. */&#xA;' ||
  'export const RECORD_TYPES: string[] = [&#xA;  ' ||
  string-join($record-types ! serialize(., map { 'method': 'json', 'escape-solidus': false() }), ',&#xA;  ') ||
  '&#xA;];&#xA;&#xA;' ||
  'export const BUILTINS: Builtin[] = [&#xA;  ' ||
  string-join($sorted ! serialize(., map { 'method': 'json', 'indent': false(), 'escape-solidus': false() }), ',&#xA;  ') ||
  '&#xA;];&#xA;'
