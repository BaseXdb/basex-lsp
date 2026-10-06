const XS = 'http://www.w3.org/2001/XMLSchema';

/** The built-in types of the XML Schema namespace that BaseX knows (`BasicType`, and the list types), by local name. */
const SCHEMA_TYPES = new Set(('item untyped anyType anySimpleType anyAtomicType error untypedAtomic string normalizedString token language NMTOKEN Name '
  + 'NCName ID IDREF ENTITY numeric float double decimal precisionDecimal integer nonPositiveInteger negativeInteger long int short byte '
  + 'nonNegativeInteger unsignedLong unsignedInt unsignedShort unsignedByte positiveInteger duration yearMonthDuration dayTimeDuration dateTime '
  + 'dateTimeStamp date time gYearMonth gYear gMonthDay gDay gMonth boolean binary base64Binary hexBinary anyURI QName NOTATION '
  + 'NMTOKENS ENTITIES IDREFS').split(' '));

/** The built-in record types of BaseX (`Records`), by namespace URI and local name: `fn:captured-group-record`, `http:response-record`, ... */
const RECORD_TYPES = new Set([
  ...('array-sort-key attribute-conversion-plan captured-group compiled-regex dateTime division element-conversion-plan load-xquery-module location '
    + 'matching-segment parsed-csv-structure random-number-generator schema-type sort-key uri-structure validation-result').split(' ')
    .map(name => `{http://www.w3.org/2005/xpath-functions}${name}-record`),
  ...'auth parse-options part response'.split(' ').map(name => `{http://expath.org/ns/http-client}${name}-record`),
  ...'inspection-issue inspection-result'.split(' ').map(name => `{http://basex.org/modules/db}${name}-record`),
  '{http://expath.org/ns/binary}infer-encoding-record',
]);

/** Whether a type of this namespace URI and local name is built into BaseX. */
export const isBuiltInType = (uri: string, local: string): boolean => uri === XS ? SCHEMA_TYPES.has(local) : RECORD_TYPES.has(`{${uri}}${local}`);
