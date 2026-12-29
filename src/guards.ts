export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function isSymbol(key: PropertyKey): key is symbol {
  return typeof key === "symbol";
}
