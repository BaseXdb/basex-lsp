xquery version "4.0";
(: a sample, with (: nested :) comments :)
declare namespace ex = "http://example.com";
declare variable $limit as xs:integer := 10;

declare function ex:titles($books as element(book)*) as xs:string* {
  for $b in $books[@year > 2000]
  order by $b/title
  return fn:string($b/title)
};

let $return := <list count="{ $limit }">&amp; text</list>
return map { "key": ex:titles(//book), 'n': 0x1F + 1.5e3 }
