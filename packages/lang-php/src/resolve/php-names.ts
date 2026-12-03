export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export const PHP_BUILTIN_CLASSES: ReadonlySet<string> = new Set([
  "Exception",
  "RuntimeException",
  "InvalidArgumentException",
  "LogicException",
  "BadMethodCallException",
  "OutOfBoundsException",
  "Throwable",
  "Error",
  "TypeError",
  "ValueError",
  "DateTime",
  "DateTimeImmutable",
  "DateTimeInterface",
  "DateInterval",
  "DateTimeZone",
  "stdClass",
  "PDO",
  "PDOStatement",
  "Closure",
  "Generator",
  "Iterator",
  "IteratorAggregate",
  "Traversable",
  "Countable",
  "ArrayAccess",
  "JsonSerializable",
  "Stringable",
  "SplFileInfo",
  "ArrayObject",
  "BackedEnum",
  "UnitEnum",
]);

export const PHP_BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set([
  "strlen",
  "substr",
  "strpos",
  "str_replace",
  "str_contains",
  "str_starts_with",
  "str_ends_with",
  "sprintf",
  "printf",
  "explode",
  "implode",
  "trim",
  "ltrim",
  "rtrim",
  "strtolower",
  "strtoupper",
  "preg_match",
  "preg_match_all",
  "preg_replace",
  "count",
  "in_array",
  "array_key_exists",
  "array_keys",
  "array_values",
  "array_map",
  "array_filter",
  "array_merge",
  "array_push",
  "array_pop",
  "array_slice",
  "array_unique",
  "sort",
  "usort",
  "is_array",
  "is_string",
  "is_int",
  "is_float",
  "is_bool",
  "is_null",
  "is_object",
  "is_callable",
  "isset",
  "empty",
  "unset",
  "json_encode",
  "json_decode",
  "file_get_contents",
  "file_put_contents",
  "file_exists",
  "is_file",
  "is_dir",
  "dirname",
  "basename",
  "realpath",
  "class_exists",
  "interface_exists",
  "method_exists",
  "function_exists",
  "get_class",
  "var_dump",
  "print_r",
  "sleep",
  "usleep",
  "time",
  "microtime",
  "date",
  "header",
  "http_response_code",
  "min",
  "max",
  "abs",
  "round",
  "floor",
  "ceil",
  "define",
  "defined",
]);

export const PHP_STOPLIST: ReadonlySet<string> = new Set([
  ...PHP_BUILTIN_FUNCTIONS,
  "getMessage",
  "getCode",
  "format",
  "count",
  "offsetGet",
  "offsetSet",
  "offsetExists",
  "jsonSerialize",
]);

function normalizeComposerSegment(seg: string): string {
  return seg.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

export function externalKeyForPhp(
  fqn: string,
  requirePackages: readonly string[],
): string | undefined {
  const clean = fqn.replace(/^\\+/, "");
  if (clean === "") return undefined;
  const parts = clean.split("\\").filter((p) => p !== "");
  const seg0 = parts[0] ?? "";
  if (parts.length === 1 && PHP_BUILTIN_CLASSES.has(seg0)) return "php";

  const norm0 = normalizeComposerSegment(seg0);
  const norm1 = parts[1] !== undefined ? normalizeComposerSegment(parts[1]) : undefined;

  // Match `vendor/pkg` when both segments match
  if (norm1 !== undefined) {
    const exactGuess = `${norm0}/${norm1}`;
    if (requirePackages.includes(exactGuess)) return exactGuess;
  }
  // Match a unique required package with the same vendor (`monolog/monolog` for `Monolog\Logger`)
  const vendorMatches = requirePackages.filter((p) => p.startsWith(`${norm0}/`));
  if (vendorMatches.length === 1 && vendorMatches[0] !== undefined) return vendorMatches[0];
  if (vendorMatches.length > 1) {
    const seg0NoDash = seg0.toLowerCase();
    const sameName = vendorMatches.find((p) => p === `${seg0NoDash}/${seg0NoDash}`);
    if (sameName !== undefined) return sameName;
    if (norm1 !== undefined) return `${norm0}/${norm1}`;
    return vendorMatches[0];
  }

  return norm1 !== undefined ? `${norm0}/${norm1}` : norm0;
}
