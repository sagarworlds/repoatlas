; C# references (capture conventions: packages/treesitter/README.md).
; `this.M()`, `base.M()`, `: this(...)`, `: base(...)`, `u?.M()`, `new()`, and type
; references are handled or enriched in postProcess (src/extract/post-process.ts).

; unqualified call: Foo(...) or Foo<T>(...)
(invocation_expression
  function: [
    (identifier) @name
    (generic_name (identifier) @name)
  ]
  arguments: (argument_list) @args) @reference.call

; member call with expression receiver: obj.Foo(...) or obj.Foo<T>(...)
(invocation_expression
  function: (member_access_expression
    expression: (_) @receiver
    name: [
      (identifier) @name
      (generic_name (identifier) @name)
    ])
  arguments: (argument_list) @args) @reference.call

; member call on this/base (this/base are unnamed tokens in tree-sitter-c-sharp)
(invocation_expression
  function: (member_access_expression
    ["this" "base"] @receiver
    name: [
      (identifier) @name
      (generic_name (identifier) @name)
    ])
  arguments: (argument_list) @args) @reference.call

; new Foo(...) / new Foo<T>(...) / new A.B.Foo(...)
(object_creation_expression
  type: [
    (identifier) @name
    (generic_name (identifier) @name)
    (qualified_name qualifier: (_) @receiver name: (identifier) @name)
    (qualified_name qualifier: (_) @receiver name: (generic_name (identifier) @name))
  ]
  arguments: (argument_list)? @args) @reference.instantiate

; base_list on classes/structs/records/interfaces: resolved to extends vs implements later
(base_list
  [
    (identifier) @name
    (generic_name (identifier) @name)
    (qualified_name qualifier: (_) @receiver name: (identifier) @name)
    (qualified_name qualifier: (_) @receiver name: (generic_name (identifier) @name))
    (primary_constructor_base_type
      type: [
        (identifier) @name
        (generic_name (identifier) @name)
        (qualified_name qualifier: (_) @receiver name: (identifier) @name)
        (qualified_name qualifier: (_) @receiver name: (generic_name (identifier) @name))
      ])
  ]) @reference.extends
