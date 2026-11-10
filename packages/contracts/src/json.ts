export const MAX_DOCUMENT_BYTES = 256 * 1024;
export const MAX_INTEGER_DIGITS = 4300;

export class ContractError extends Error {
  constructor(message = "Invalid canonical contract") {
    super(message);
    this.name = "ContractError";
  }
}

export class PythonFloat {
  readonly value: number;
  constructor(value: number) {
    if (!Number.isFinite(value))
      throw new ContractError("Numbers must be finite");
    this.value = value;
    Object.freeze(this);
  }
  toJSON(): never {
    throw new ContractError(
      "Use canonicalJson to preserve floating-point identity",
    );
  }
}

export type Numeric = number | bigint | PythonFloat;
export type Scalar = string | boolean | Numeric;
export type Json = null | Scalar | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export function isNumeric(value: unknown): value is Numeric {
  return (
    typeof value === "number" ||
    typeof value === "bigint" ||
    value instanceof PythonFloat
  );
}

export function numeric(value: Numeric): number | bigint {
  return value instanceof PythonFloat ? value.value : value;
}

export function equalScalar(a: Scalar, b: Scalar): boolean {
  // Python enums use numeric equality, including bool == 0/1.
  const left =
    typeof a === "boolean" ? Number(a) : isNumeric(a) ? numeric(a) : a;
  const right =
    typeof b === "boolean" ? Number(b) : isNumeric(b) ? numeric(b) : b;
  if (typeof left === "string" || typeof right === "string")
    return left === right;
  if (typeof left === typeof right) return left === right;
  const integer = typeof left === "bigint" ? left : right;
  const floating = typeof left === "number" ? left : right;
  return (
    typeof floating === "number" &&
    Number.isInteger(floating) &&
    BigInt(floating) === integer
  );
}

export function codePointLength(value: string): number {
  return [...value].length;
}

function validString(value: string): string {
  if (!value.isWellFormed()) throw new ContractError("Invalid Unicode string");
  return value;
}

function floatText(value: number): string {
  if (Object.is(value, -0)) return "-0.0";
  if (value === 0) return "0.0";
  const exponential = value.toExponential();
  const [mantissa = "", exponentText = "0"] = exponential.split("e");
  const exponent = Number(exponentText);
  if (exponent < -4 || exponent >= 16) {
    return `${mantissa}e${exponent < 0 ? "-" : "+"}${Math.abs(exponent).toString().padStart(2, "0")}`;
  }
  const text = value.toString();
  return text.includes(".") ? text : text + ".0";
}

function compareKeys(a: string, b: string): number {
  const left = [...a],
    right = [...b];
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i]!.codePointAt(0)! - right[i]!.codePointAt(0)!;
    if (difference) return difference;
  }
  return left.length - right.length;
}

export function canonicalJson(value: unknown, bounded = true): string {
  const active = new Set<object>();
  function encode(item: unknown, depth: number): string {
    if (depth > 128) throw new ContractError("JSON nesting limit");
    if (item === null) return "null";
    if (typeof item === "string") return JSON.stringify(validString(item));
    if (typeof item === "boolean") return item ? "true" : "false";
    if (typeof item === "bigint") {
      const text = item.toString();
      if (text.replace("-", "").length > MAX_INTEGER_DIGITS)
        throw new ContractError("Integer exceeds Python reference digit limit");
      return text;
    }
    if (item instanceof PythonFloat) return floatText(item.value);
    if (typeof item === "number") {
      if (!Number.isFinite(item))
        throw new ContractError("Numbers must be finite");
      if (!Number.isInteger(item)) return floatText(item);
      if (!Number.isSafeInteger(item))
        throw new ContractError(
          "Unsafe integer: supply bigint or PythonFloat explicitly",
        );
      return Object.is(item, -0) ? "0" : item.toString();
    }
    if (typeof item !== "object" || item === undefined)
      throw new ContractError();
    if (active.has(item)) throw new ContractError("Cyclic JSON");
    const prototype = Object.getPrototypeOf(item);
    if (
      !Array.isArray(item) &&
      prototype !== Object.prototype &&
      prototype !== null
    )
      throw new ContractError("Plain JSON objects required");
    active.add(item);
    if (Array.isArray(item))
      for (let i = 0; i < item.length; i++)
        if (!Object.hasOwn(item, i))
          throw new ContractError("Sparse JSON arrays are unsupported");
    const result = Array.isArray(item)
      ? "[" + item.map((child) => encode(child, depth + 1)).join(",") + "]"
      : "{" +
        Object.keys(item)
          .sort(compareKeys)
          .map(
            (key) =>
              `${JSON.stringify(validString(key))}:${encode((item as Record<string, unknown>)[key], depth + 1)}`,
          )
          .join(",") +
        "}";
    active.delete(item);
    return result;
  }
  const text = encode(value, 0);
  if (bounded && new TextEncoder().encode(text).length > MAX_DOCUMENT_BYTES)
    throw new ContractError("Canonical JSON exceeds 256 KiB");
  return text;
}

export function parseJson(text: string): Json {
  let position = 0;
  function whitespace() {
    while (/\s/u.test(text[position] ?? "") && position < text.length) {
      if (!" \r\n\t".includes(text[position]!))
        throw new ContractError("Invalid JSON whitespace");
      position++;
    }
  }
  function string(): string {
    const start = position++;
    while (position < text.length) {
      const char = text[position++];
      if (char === "\\") {
        position++;
        continue;
      }
      if (char === '"') {
        try {
          return JSON.parse(text.slice(start, position)) as string;
        } catch {
          throw new ContractError("Invalid JSON string");
        }
      }
    }
    throw new ContractError("Unterminated JSON string");
  }
  function read(depth: number): Json {
    if (depth > 128) throw new ContractError("JSON nesting limit");
    whitespace();
    const char = text[position];
    if (char === '"') return string();
    if (char === "{" || char === "[") {
      position++;
      const object: JsonObject = Object.create(null) as JsonObject;
      const list: Json[] = [];
      const close = char === "{" ? "}" : "]";
      whitespace();
      if (text[position] === close) {
        position++;
        return char === "{" ? object : list;
      }
      while (true) {
        if (char === "{") {
          whitespace();
          if (text[position] !== '"')
            throw new ContractError("Object key required");
          const key = string();
          if (Object.hasOwn(object, key))
            throw new ContractError("Duplicate JSON object key");
          whitespace();
          if (text[position++] !== ":")
            throw new ContractError("Missing JSON colon");
          object[key] = read(depth + 1);
        } else list.push(read(depth + 1));
        whitespace();
        const separator = text[position++];
        if (separator === close) return char === "{" ? object : list;
        if (separator !== ",")
          throw new ContractError("Invalid JSON separator");
      }
    }
    for (const [literal, value] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const) {
      if (text.startsWith(literal, position)) {
        position += literal.length;
        return value;
      }
    }
    const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(
      text.slice(position),
    )?.[0];
    if (!token) throw new ContractError("Invalid JSON value");
    position += token.length;
    if (/[.eE]/.test(token)) return new PythonFloat(Number(token));
    if (token.replace("-", "").length > MAX_INTEGER_DIGITS)
      throw new ContractError("Integer exceeds Python reference digit limit");
    const integer = BigInt(token);
    return integer <= BigInt(Number.MAX_SAFE_INTEGER) &&
      integer >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(integer)
      : integer;
  }
  const result = read(0);
  whitespace();
  if (position !== text.length) throw new ContractError("Trailing JSON data");
  return result;
}

export function cloneJson<T>(value: T): T {
  const active = new Set<object>();
  function copy(item: unknown, depth: number): unknown {
    if (depth > 128) throw new ContractError("JSON nesting limit");
    if (item instanceof PythonFloat) return new PythonFloat(item.value);
    if (typeof item === "string") return validString(item);
    if (item === null || typeof item === "boolean" || typeof item === "bigint")
      return item;
    if (typeof item === "number") {
      if (
        !Number.isFinite(item) ||
        (Number.isInteger(item) && !Number.isSafeInteger(item))
      )
        throw new ContractError("Invalid native number");
      return Number.isInteger(item) ? item : new PythonFloat(item);
    }
    if (typeof item !== "object" || item === undefined || active.has(item))
      throw new ContractError("Invalid JSON object");
    const prototype = Object.getPrototypeOf(item);
    if (
      !Array.isArray(item) &&
      prototype !== null &&
      prototype !== Object.prototype
    )
      throw new ContractError("Plain JSON objects required");
    active.add(item);
    const result = Array.isArray(item)
      ? item.map((child) => copy(child, depth + 1))
      : Object.fromEntries(
          Object.entries(item).map(([key, child]) => [
            key,
            copy(child, depth + 1),
          ]),
        );
    active.delete(item);
    return result;
  }
  return copy(value, 0) as T;
}

export function shapeValue(value: unknown): unknown {
  if (value instanceof PythonFloat) return value.value;
  if (typeof value === "bigint") return 0;
  if (Array.isArray(value)) return value.map(shapeValue);
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const [key, item] of Object.entries(value))
      result[key] = shapeValue(item);
    return result;
  }
  return value;
}
