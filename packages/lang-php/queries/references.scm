; PHP references (capture conventions: packages/treesitter/README.md).

; function call: foo(...) or \App\foo(...) or \foo(...)
(function_call_expression
  function: [
    (name) @name
    (qualified_name
      prefix: (namespace_name) @receiver
      (name) @name)
    (qualified_name
      prefix: "\\" @receiver
      (name) @name)
  ]
  arguments: (arguments) @args) @reference.call

; member call: $this->foo(...), $u->foo(...), $this->repo->foo(...)
(member_call_expression
  object: (_) @receiver
  name: (name) @name
  arguments: (arguments) @args) @reference.call

; nullsafe member call: $u?->foo(...)
(nullsafe_member_call_expression
  object: (_) @receiver
  name: (name) @name
  arguments: (arguments) @args) @reference.call

; scoped/static call: self::foo(...), static::foo(...), parent::foo(...), User::create(...)
(scoped_call_expression
  scope: (_) @receiver
  name: (name) @name
  arguments: (arguments) @args) @reference.call

; instantiation: new User(...) or new \App\Models\User(...) or new \stdClass(...)
(object_creation_expression
  [
    (name) @name
    (qualified_name
      prefix: (namespace_name) @receiver
      (name) @name)
    (qualified_name
      prefix: "\\" @receiver
      (name) @name)
  ]
  arguments: (arguments)? @args) @reference.instantiate

; extends on class or interface
(class_declaration
  (base_clause
    [
      (name) @name
      (qualified_name
        prefix: (namespace_name) @receiver
        (name) @name)
      (qualified_name
        prefix: "\\" @receiver
        (name) @name)
    ])) @reference.extends

(interface_declaration
  (base_clause
    [
      (name) @name
      (qualified_name
        prefix: (namespace_name) @receiver
        (name) @name)
      (qualified_name
        prefix: "\\" @receiver
        (name) @name)
    ])) @reference.extends

; implements on class or enum
(class_interface_clause
  [
    (name) @name
    (qualified_name
      prefix: (namespace_name) @receiver
      (name) @name)
    (qualified_name
      prefix: "\\" @receiver
      (name) @name)
  ]) @reference.implements
