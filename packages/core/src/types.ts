import { RECORD_TYPES, SCHEMA_TYPES } from './builtins.ts';

const XS = 'http://www.w3.org/2001/XMLSchema';

const RECORDS = new Set(RECORD_TYPES);

/** The type of the XML Schema namespace with this URI and local name, if BaseX knows it. */
export const schemaType = (uri: string, local: string): { item: boolean; cast: string } | undefined =>
  uri === XS && Object.hasOwn(SCHEMA_TYPES, local) ? SCHEMA_TYPES[local] : undefined;

/** Whether a type of this namespace URI and local name is built into BaseX as an item type. */
export const isBuiltInType = (uri: string, local: string): boolean => uri === XS ? !!schemaType(uri, local)?.item : RECORDS.has(`{${uri}}${local}`);
