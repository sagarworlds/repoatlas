; Rust definitions (capture conventions: packages/treesitter/README.md).
; Top-level and module-nested structs, enums, unions, traits, functions, plus methods
; inside impl and trait blocks. Methods inside impl blocks are attached to their target
; type in postProcess (src/extract/post-process.ts).

(struct_item
  name: (type_identifier) @name) @definition.class

(enum_item
  name: (type_identifier) @name) @definition.class

(union_item
  name: (type_identifier) @name) @definition.class

(trait_item
  name: (type_identifier) @name) @definition.interface

; Functions at file or module level
(source_file
  (function_item name: (identifier) @name) @definition.function)

(mod_item
  body: (declaration_list
    (function_item name: (identifier) @name) @definition.function))

; Methods inside impl and trait blocks
(impl_item
  body: (declaration_list
    (function_item name: (identifier) @name) @definition.method))

(trait_item
  body: (declaration_list
    (function_item name: (identifier) @name) @definition.method))

(trait_item
  body: (declaration_list
    (function_signature_item name: (identifier) @name) @definition.method))
