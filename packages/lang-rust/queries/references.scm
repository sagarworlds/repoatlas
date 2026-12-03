; Rust references (macros `foo!()` are intentionally excluded in v1).

; Unqualified call: foo(...) or foo::<T>(...)
(call_expression
  function: [
    (identifier) @name
    (generic_function function: (identifier) @name)
  ]
  arguments: (arguments) @args) @reference.call

; Method call: obj.foo(...) or obj.foo::<T>(...)
(call_expression
  function: [
    (field_expression
      value: (_) @receiver
      field: (field_identifier) @name)
    (generic_function
      function: (field_expression
        value: (_) @receiver
        field: (field_identifier) @name))
  ]
  arguments: (arguments) @args) @reference.call

; Associated/path call: User::new(...) or crate::a::b(...) or User::new::<T>(...)
(call_expression
  function: [
    (scoped_identifier
      path: (_) @receiver
      name: (identifier) @name)
    (generic_function
      function: (scoped_identifier
        path: (_) @receiver
        name: (identifier) @name))
  ]
  arguments: (arguments) @args) @reference.call

; Struct literal: User { ... } or crate::models::User { ... }
(struct_expression
  name: [
    (type_identifier) @name
    (generic_type type: (type_identifier) @name)
    (scoped_type_identifier path: (_) @receiver name: (type_identifier) @name)
    (generic_type type: (scoped_type_identifier path: (_) @receiver name: (type_identifier) @name))
  ]) @reference.instantiate

; Trait inheritance: trait Child: Parent + Other
(trait_item
  bounds: (trait_bounds
    [
      (type_identifier) @name
      (generic_type type: (type_identifier) @name)
      (scoped_type_identifier path: (_) @receiver name: (type_identifier) @name)
    ])) @reference.extends
