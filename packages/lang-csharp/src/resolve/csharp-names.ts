export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `System.Object` methods inherited by every C# type. */
export const OBJECT_METHODS: ReadonlySet<string> = new Set([
  "ToString",
  "Equals",
  "GetHashCode",
  "GetType",
  "ReferenceEquals",
  "Finalize",
  "MemberwiseClone",
]);

/** Common .NET BCL / LINQ / collection / Task method names excluded from name-matching. */
export const CSHARP_STOPLIST: ReadonlySet<string> = new Set([
  ...OBJECT_METHODS,
  "Add",
  "AddRange",
  "Remove",
  "RemoveAt",
  "Clear",
  "Contains",
  "ContainsKey",
  "TryGetValue",
  "Count",
  "Any",
  "All",
  "Where",
  "Select",
  "SelectMany",
  "First",
  "FirstOrDefault",
  "Single",
  "SingleOrDefault",
  "Last",
  "LastOrDefault",
  "OrderBy",
  "OrderByDescending",
  "GroupBy",
  "ToList",
  "ToArray",
  "ToDictionary",
  "ToHashSet",
  "AsEnumerable",
  "OfType",
  "Cast",
  "Append",
  "Format",
  "Join",
  "Split",
  "Trim",
  "TrimStart",
  "TrimEnd",
  "Substring",
  "StartsWith",
  "EndsWith",
  "Replace",
  "IsNullOrEmpty",
  "IsNullOrWhiteSpace",
  "Dispose",
  "DisposeAsync",
  "Close",
  "Open",
  "Read",
  "Write",
  "WriteLine",
  "ReadLine",
  "Flush",
  "ConfigureAwait",
  "GetAwaiter",
  "FromResult",
  "WhenAll",
  "WhenAny",
  "Delay",
  "Run",
  "Clone",
  "CompareTo",
  "GetEnumerator",
  "MoveNext",
  "Parse",
  "TryParse",
]);

export function namespacePartOf(fqn: string): string {
  const dot = fqn.lastIndexOf(".");
  return dot < 0 ? "" : fqn.slice(0, dot);
}

export function isDotnetNamespace(ns: string): boolean {
  return (
    ns === "System" || ns.startsWith("System.") || ns === "Microsoft" || ns.startsWith("Microsoft.")
  );
}

/**
 * Maps an external C# namespace or qualified name to its NuGet external key:
 * 1. Longest declared `.csproj` `<PackageReference>` prefix (e.g. `Newtonsoft.Json`)
 * 2. `System.*` / `Microsoft.*` -> `"dotnet"`
 * 3. Fallback: first 2 dot-segments (or 1 if single-segment).
 */
export function externalKeyFor(
  nsOrType: string,
  packageIds: readonly string[],
): string | undefined {
  if (nsOrType === "") return undefined;
  let bestPkg: string | undefined;
  for (const pkg of packageIds) {
    if (nsOrType === pkg || nsOrType.startsWith(`${pkg}.`)) {
      if (bestPkg === undefined || pkg.length > bestPkg.length) bestPkg = pkg;
    }
  }
  if (bestPkg !== undefined) return bestPkg;
  if (isDotnetNamespace(nsOrType)) return "dotnet";
  const parts = nsOrType.split(".");
  if (parts.length >= 2) return `${parts[0]}.${parts[1]}`;
  return parts[0];
}

export function isCapitalised(name: string): boolean {
  const ch = name.charAt(0);
  return ch >= "A" && ch <= "Z";
}
