; C# definitions (capture conventions: packages/treesitter/README.md).
; Types declared at file level, inside namespaces (block or file-scoped), nested inside
; other types, or wrapped in preprocessor directives (#if/#elif/#else); plus methods and
; constructors inside type bodies. Local functions and properties are excluded in v1.

(class_declaration name: (identifier) @name) @definition.class
(struct_declaration name: (identifier) @name) @definition.class
(record_declaration name: (identifier) @name) @definition.class
(enum_declaration name: (identifier) @name) @definition.class
(interface_declaration name: (identifier) @name) @definition.interface
(method_declaration name: (identifier) @name) @definition.method
(constructor_declaration name: (identifier) @name) @definition.method
