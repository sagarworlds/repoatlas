; Rust `use` and `mod foo;` declarations (also parsed in full detail by postProcess).

(use_declaration
  argument: (identifier) @import.module) @import

(use_declaration
  argument: (scoped_identifier) @import.module) @import

(use_declaration
  argument: (use_as_clause
    path: (_) @import.module
    alias: (identifier) @import.alias)) @import

(use_declaration
  argument: (use_wildcard
    (_) @import.module) @import.wildcard) @import

(use_declaration
  argument: (scoped_use_list
    path: (_) @import.module)) @import

(mod_item
  name: (identifier) @import.module
  !body) @import
