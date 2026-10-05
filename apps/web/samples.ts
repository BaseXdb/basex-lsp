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
    name: 'A grammar ambiguity',
    text: `(: "div" is also an operator, so the grammar cannot tell the name from the operator: shown as a hint, not as an error :)
element div { attribute class { "x" }, "text" }
`,
  },
];
