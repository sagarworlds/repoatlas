/** File paths that identify C# test projects or test files. */
export function isCSharpTestPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const segments = lower.split("/");
  if (
    segments.some(
      (s) =>
        s === "test" ||
        s === "tests" ||
        s.endsWith(".tests") ||
        s.endsWith(".test") ||
        s.endsWith(".specs") ||
        s.endsWith(".unittest") ||
        s.endsWith(".unittests"),
    )
  ) {
    return true;
  }
  const base = segments[segments.length - 1] ?? "";
  return base.endsWith("tests.cs") || base.endsWith("test.cs") || base.endsWith("specs.cs");
}

const TEST_CLASS_SUFFIXES = ["Tests", "Test", "Spec", "Specs"];

export function isCSharpTestClassName(name: string): boolean {
  return TEST_CLASS_SUFFIXES.some((suffix) => name.length > suffix.length && name.endsWith(suffix));
}

const TEST_ATTRIBUTES: ReadonlySet<string> = new Set([
  "Fact",
  "Theory",
  "Test",
  "TestCase",
  "TestMethod",
  "DataTestMethod",
  "TestClass",
  "TestFixture",
  "SetUp",
  "TearDown",
  "OneTimeSetUp",
  "OneTimeTearDown",
  "TestInitialize",
  "TestCleanup",
  "ClassInitialize",
]);

/** Recognizes xUnit / NUnit / MSTest attributes (short or qualified name, with or without `Attribute`). */
export function isCSharpTestAttribute(attrName: string): boolean {
  const short = attrName.slice(attrName.lastIndexOf(".") + 1);
  const stripped = short.endsWith("Attribute") ? short.slice(0, -"Attribute".length) : short;
  return TEST_ATTRIBUTES.has(short) || TEST_ATTRIBUTES.has(stripped);
}
