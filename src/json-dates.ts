import { types } from "node:util";

import { isSymbol } from "./guards";
import type { HTTPBody } from "./http-result";

type JSONValue = HTTPBody | undefined;
type JSONRecord = Record<string, JSONValue>;

const NOT_PLAIN_DATA = Symbol("not plain data");

type Container = JSONRecord | readonly HTTPBody[];
type Written = JSONValue | typeof NOT_PLAIN_DATA;

const MIN_ROWS = 50;
const MAX_DEPTH = 32;

const DATE_METHODS = [
  "toJSON",
  "toISOString",
  "valueOf",
  Symbol.toPrimitive,
  "getUTCFullYear",
  "getUTCMonth",
  "getUTCDate",
  "getUTCHours",
  "getUTCMinutes",
  "getUTCSeconds",
  "getUTCMilliseconds",
] as const;

const TWO_DIGITS = Array.from({ length: 60 }, (_, value) =>
  String(value).padStart(2, "0"),
);

function isArray(value: Written): value is readonly HTTPBody[] {
  return Array.isArray(value);
}

function isRecord(value: Written): value is JSONRecord {
  return typeof value === "object" && value !== null;
}

function isFunction(value: Written): value is Written & Function {
  return typeof value === "function";
}

function isBigInt(value: Written): value is Written & bigint {
  return typeof value === "bigint";
}

function isNativeMethod(method: Written, key: string | symbol): boolean {
  const name = isSymbol(key) ? `[${key.description}]` : key;
  return (
    isFunction(method) &&
    Function.prototype.toString.call(method) ===
      `function ${name}() { [native code] }`
  );
}

function readData(holder: Container | Date, key: PropertyKey): Written {
  const descriptor: TypedPropertyDescriptor<JSONValue> | undefined =
    Object.getOwnPropertyDescriptor(holder, key);
  return descriptor !== undefined && "value" in descriptor
    ? descriptor.value
    : NOT_PLAIN_DATA;
}

const nativeDateMethods = DATE_METHODS.map((key) => {
  const method = readData(Date.prototype, key);
  return { key, method, isNative: isNativeMethod(method, key) };
});

function hasNativeDatePrototype(): boolean {
  return (
    !("toJSON" in Array.prototype) &&
    nativeDateMethods.every(
      ({ key, method, isNative }) =>
        isNative && readData(Date.prototype, key) === method,
    )
  );
}

function writeDate(date: Date): Written {
  if (
    Object.getPrototypeOf(date) !== Date.prototype ||
    Reflect.ownKeys(date).length > 0
  ) {
    return NOT_PLAIN_DATA;
  }
  const year = date.getUTCFullYear();
  if (Number.isNaN(year)) {
    return null;
  }
  if (year < 1000 || year > 9999) {
    return date.toISOString();
  }
  const month = TWO_DIGITS[date.getUTCMonth() + 1];
  const day = TWO_DIGITS[date.getUTCDate()];
  const hours = TWO_DIGITS[date.getUTCHours()];
  const minutes = TWO_DIGITS[date.getUTCMinutes()];
  const seconds = TWO_DIGITS[date.getUTCSeconds()];
  const milliseconds = String(date.getUTCMilliseconds()).padStart(3, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}.${milliseconds}Z`;
}

function isPlainData(value: Container): boolean {
  let link: object | null = value;
  while (link !== null) {
    if (types.isProxy(link)) {
      return false;
    }
    link = Reflect.getPrototypeOf(link);
  }
  return !(
    "toJSON" in value ||
    types.isBoxedPrimitive(value) ||
    Object.getOwnPropertySymbols(value).length > 0
  );
}

function writeArray(
  values: readonly HTTPBody[],
  ancestors: JSONValue[],
): Written {
  const copy: HTTPBody[] = [];
  let holdsDate = false;
  for (let index = 0; index < values.length; index++) {
    const value = readData(values, index);
    const written = writeValue(value, ancestors);
    if (written === NOT_PLAIN_DATA) {
      return NOT_PLAIN_DATA;
    }
    holdsDate ||= written !== value;
    copy.push(written ?? null);
  }
  return holdsDate ? copy : values;
}

function writeRecord(record: JSONRecord, ancestors: JSONValue[]): Written {
  const changes: [key: string, written: JSONValue][] = [];
  for (const key of Object.keys(record)) {
    const value = readData(record, key);
    const written = writeValue(value, ancestors);
    if (written === NOT_PLAIN_DATA) {
      return NOT_PLAIN_DATA;
    }
    if (written !== value) {
      changes.push([key, written]);
    }
  }
  if (changes.length === 0) {
    return record;
  }
  const copy = { ...record };
  for (const [key, written] of changes) {
    copy[key] = written;
  }
  return copy;
}

function writeValue(value: Written, ancestors: JSONValue[]): Written {
  if (isFunction(value) || isBigInt(value)) {
    return NOT_PLAIN_DATA;
  }
  if (!isRecord(value)) {
    return value;
  }
  if (types.isDate(value)) {
    return writeDate(value);
  }
  if (
    ancestors.length === MAX_DEPTH ||
    ancestors.includes(value) ||
    !isPlainData(value)
  ) {
    return NOT_PLAIN_DATA;
  }
  ancestors.push(value);
  const written = isArray(value)
    ? writeArray(value, ancestors)
    : writeRecord(value, ancestors);
  ancestors.pop();
  return written;
}

function startsWithDatedRow(rows: readonly HTTPBody[]): boolean {
  if (types.isProxy(rows) || rows.length < MIN_ROWS) {
    return false;
  }
  const row = readData(rows, 0);
  if (!isRecord(row) || types.isProxy(row)) {
    return false;
  }
  for (const key of Object.keys(row)) {
    if (types.isDate(readData(row, key))) {
      return true;
    }
  }
  return false;
}

/**
 * Writes the dates of an array of rows as the text `JSON.stringify` gives them,
 * which it does faster than `Date.prototype.toJSON`.
 *
 * Only an array of at least 50 rows whose first row holds a `Date` is copied.
 * It is read without running a getter, a proxy trap or a `toJSON` method, and
 * is returned as is when it holds one.
 *
 * @param body Response body, never mutated
 * @returns A body with the same JSON text
 */
export function writeDates(body: HTTPBody): HTTPBody {
  if (
    !isArray(body) ||
    !startsWithDatedRow(body) ||
    !hasNativeDatePrototype()
  ) {
    return body;
  }
  const written = writeValue(body, []);
  return written === NOT_PLAIN_DATA || written === undefined ? body : written;
}
