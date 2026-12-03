/**
 * Minimal, never-throwing reader for NuGet package ids from `.csproj` and
 * `Directory.Packages.props` XML files.
 *
 * Security: tokenizer only (no XML parser, no entity expansion, capped size and depth).
 */

const MAX_XML_CHARS = 2_000_000;

function isPackageIdChar(ch: string): boolean {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    (ch >= "0" && ch <= "9") ||
    ch === "." ||
    ch === "-" ||
    ch === "_"
  );
}

export function isPlainPackageId(text: string): boolean {
  if (text === "" || text.length > 200) return false;
  for (const ch of text) if (!isPackageIdChar(ch)) return false;
  return !text.startsWith(".") && !text.endsWith(".");
}

function findTagEnd(xml: string, start: number): number {
  let quote = "";
  for (let i = start; i < xml.length; i++) {
    const ch = xml.charAt(i);
    if (quote !== "") {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function skipPast(xml: string, from: number, marker: string): number {
  const end = xml.indexOf(marker, from);
  return end < 0 ? xml.length : end + marker.length;
}

function extractAttr(tagBody: string, attrName: string): string | undefined {
  let i = 0;
  while (i < tagBody.length) {
    while (i < tagBody.length && " \t\r\n/".includes(tagBody.charAt(i))) i++;
    const nameStart = i;
    while (i < tagBody.length && !" \t\r\n=/>".includes(tagBody.charAt(i))) i++;
    const name = tagBody.slice(nameStart, i);
    while (i < tagBody.length && " \t\r\n".includes(tagBody.charAt(i))) i++;
    if (tagBody.charAt(i) !== "=") continue;
    i++;
    while (i < tagBody.length && " \t\r\n".includes(tagBody.charAt(i))) i++;
    const quote = tagBody.charAt(i);
    if (quote !== '"' && quote !== "'") continue;
    i++;
    const valStart = i;
    while (i < tagBody.length && tagBody.charAt(i) !== quote) i++;
    const value = tagBody.slice(valStart, i);
    i++;
    if (name.toLowerCase() === attrName.toLowerCase()) return value;
  }
  return undefined;
}

/** Sorted, unique NuGet package IDs from `<PackageReference Include="...">` / `<PackageVersion Include="...">`. */
export function csprojPackageIds(xml: string): string[] {
  const ids = new Set<string>();
  try {
    const text = xml.length > MAX_XML_CHARS ? xml.slice(0, MAX_XML_CHARS) : xml;
    let i = 0;
    while (i < text.length) {
      const lt = text.indexOf("<", i);
      if (lt < 0) break;
      if (text.startsWith("<!--", lt)) {
        i = skipPast(text, lt + 4, "-->");
        continue;
      }
      if (text.startsWith("<![CDATA[", lt)) {
        i = skipPast(text, lt + 9, "]]>");
        continue;
      }
      if (text.startsWith("<?", lt)) {
        i = skipPast(text, lt + 2, "?>");
        continue;
      }
      if (text.startsWith("<!", lt)) {
        i = skipPast(text, lt + 2, ">");
        continue;
      }
      const end = findTagEnd(text, lt + 1);
      if (end < 0) break;
      const raw = text.slice(lt + 1, end);
      i = end + 1;
      if (raw.startsWith("/")) continue;
      let nameEnd = 0;
      while (nameEnd < raw.length && !" \t\r\n/".includes(raw.charAt(nameEnd))) nameEnd++;
      const tagName = raw.slice(0, nameEnd);
      if (tagName === "PackageReference" || tagName === "PackageVersion") {
        const inc = extractAttr(raw.slice(nameEnd), "Include")?.trim();
        if (inc !== undefined && isPlainPackageId(inc)) ids.add(inc);
      }
    }
  } catch {
    // Keep any packages found so far.
  }
  return [...ids].sort();
}
