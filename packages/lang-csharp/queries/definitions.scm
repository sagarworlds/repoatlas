; C# definitions (capture conventions: packages/treesitter/README.md).
; Types declared at file level, inside namespaces (block or file-scoped), or nested inside
; other types; plus methods and constructors inside type bodies.
; Local functions and properties are intentionally excluded in v1.

; top-level types (including after file_scoped_namespace_declaration)
(compilation_unit
  [(class_declaration name: (identifier) @name) @definition.class
   (struct_declaration name: (identifier) @name) @definition.class
   (record_declaration name: (identifier) @name) @definition.class
   (enum_declaration name: (identifier) @name) @definition.class
   (interface_declaration name: (identifier) @name) @definition.interface])

; types inside block-scoped namespaces
(namespace_declaration
  body: (declaration_list
    [(class_declaration name: (identifier) @name) @definition.class
     (struct_declaration name: (identifier) @name) @definition.class
     (record_declaration name: (identifier) @name) @definition.class
     (enum_declaration name: (identifier) @name) @definition.class
     (interface_declaration name: (identifier) @name) @definition.interface]))

; members of classes, structs, records, and interfaces
(class_declaration
  body: (declaration_list
    [(class_declaration name: (identifier) @name) @definition.class
     (struct_declaration name: (identifier) @name) @definition.class
     (record_declaration name: (identifier) @name) @definition.class
     (enum_declaration name: (identifier) @name) @definition.class
     (interface_declaration name: (identifier) @name) @definition.interface
     (method_declaration name: (identifier) @name) @definition.method
     (constructor_declaration name: (identifier) @name) @definition.method]))

(struct_declaration
  body: (declaration_list
    [(class_declaration name: (identifier) @name) @definition.class
     (struct_declaration name: (identifier) @name) @definition.class
     (record_declaration name: (identifier) @name) @definition.class
     (enum_declaration name: (identifier) @name) @definition.class
     (interface_declaration name: (identifier) @name) @definition.interface
     (method_declaration name: (identifier) @name) @definition.method
     (constructor_declaration name: (identifier) @name) @definition.method]))

(record_declaration
  body: (declaration_list
    [(class_declaration name: (identifier) @name) @definition.class
     (struct_declaration name: (identifier) @name) @definition.class
     (record_declaration name: (identifier) @name) @definition.class
     (enum_declaration name: (identifier) @name) @definition.class
     (interface_declaration name: (identifier) @name) @definition.interface
     (method_declaration name: (identifier) @name) @definition.method
     (constructor_declaration name: (identifier) @name) @definition.method]))

(interface_declaration
  body: (declaration_list
    [(class_declaration name: (identifier) @name) @definition.class
     (struct_declaration name: (identifier) @name) @definition.class
     (record_declaration name: (identifier) @name) @definition.class
     (enum_declaration name: (identifier) @name) @definition.class
     (interface_declaration name: (identifier) @name) @definition.interface
     (method_declaration name: (identifier) @name) @definition.method]))
