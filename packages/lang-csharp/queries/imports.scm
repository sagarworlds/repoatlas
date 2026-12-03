; C# using directives (capture conventions: packages/treesitter/README.md).
;   using Foo.Bar;              -> wildcard "Foo.Bar"
;   using Alias = Foo.Bar.Baz;  -> module   "Foo.Bar.Baz" alias "Alias"
;   using static Foo.Bar.Util;  -> module   "Foo.Bar.Util"
; `global using` and `using static` flags are also captured in postProcess (`cs.usings`).

; using Alias = NamespaceOrType;
(using_directive
  name: (identifier) @import.alias
  [(identifier) (qualified_name) (generic_name) (alias_qualified_name)] @import.module) @import

; using static Namespace.Type;
((using_directive
   [(identifier) (qualified_name) (generic_name) (alias_qualified_name)] @import.module) @import
 (#match? @import "^(global\\s+)?using\\s+static\\b"))

; using Namespace;
((using_directive
   "using" @import.wildcard
   [(identifier) (qualified_name) (alias_qualified_name)] @import.module) @import
 (#not-match? @import "=")
 (#not-match? @import "^(global\\s+)?using\\s+static\\b"))
