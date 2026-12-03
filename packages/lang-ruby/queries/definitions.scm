; Ruby definitions (capture conventions: packages/treesitter/README.md).
; Classes and modules are both mapped to definition.class (modules act as namespaces
; and mixins). Nested `class A::B` names are handled in postProcess.

(class
  name: [
    (constant) @name
    (scope_resolution name: (constant) @name)
  ]) @definition.class

(module
  name: [
    (constant) @name
    (scope_resolution name: (constant) @name)
  ]) @definition.class

(method
  name: (identifier) @name) @definition.method

(singleton_method
  name: (identifier) @name) @definition.method
