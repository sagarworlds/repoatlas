; Ruby references (bare identifiers and `super` are handled in postProcess so
; local assignments/parameters are excluded per LANGUAGE_PLUGINS.md).

; call without receiver: foo(...)
(call
  !receiver
  method: (identifier) @name
  arguments: (argument_list)? @args) @reference.call

; call with receiver: obj.foo(...) or Admin::User.create(...) or self.foo(...)
(call
  receiver: (_) @receiver
  method: (identifier) @name
  arguments: (argument_list)? @args) @reference.call

; inheritance: class Child < Base or class Child < Admin::Base
(class
  superclass: (superclass
    [
      (constant) @name
      (scope_resolution scope: (_) @receiver name: (constant) @name)
    ])) @reference.extends
