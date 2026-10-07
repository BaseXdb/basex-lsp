export const samples = [
  {
    name: 'A module',
    text: `xquery version "4.0";
(: A module with a function, a FLWOR expression and a constructor :)
declare namespace ex = "http://example.com";
declare variable $limit as xs:integer := 3;

declare function ex:titles($books as element(book)*, $min := 2000) as xs:string* {
  for $b in $books[@year > $min]
  order by $b/title
  return fn:string($b/title)
};

(: keywords can be names: this is a variable and an element, not a clause :)
let $return := <list count="{ $limit }">&amp; text</list>
for $t at $p in ex:titles(//book)
where $p <= $limit
return map { "pos": $p, 'title': $t, "items": [ $return ] }
`,
  },
  {
    name: 'Syntax errors',
    text: `declare function local:f($a) {
  $a +
};

for $x in (1, 2 return $x

let $y := 3 4
return $y
`,
  },
  {
    name: 'Static errors and hints',
    text: `(: no syntax error: the static errors, a warning and hints that the language support finds :)
declare namespace unused = "urn:unused";
declare variable $never := 1;

declare function local:twice($n) { $n * 2 };
declare function local:never($n) { $n };
declare function local:context() { . + 1 };

let $unused := 5
return (
  local:twice(1, 2),    (: wrong number of arguments :)
  local:missing(),      (: no such function :)
  $undeclared,          (: no such variable :)
  p:name(),             (: the prefix is not declared :)
  1 instance of xs:nonsense
)
`,
  },
  {
    name: 'A grammar ambiguity',
    text: `(: "div" is also an operator, so the grammar cannot tell the name from the operator: shown as a hint, not as an error :)
element div { attribute class { "x" }, "text" }
`,
  },
];
