; PHP namespace use declarations (also flattened in postProcess for grouped uses).

(namespace_use_declaration
  (namespace_use_clause
    [(name) (qualified_name)] @import.module
    alias: (name)? @import.alias)) @import

(namespace_use_declaration
  (namespace_name) @import.module
  body: (namespace_use_group)) @import
