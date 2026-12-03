; Ruby require / require_relative calls (enriched with kind in postProcess).

((call
   method: (identifier) @_fn
   arguments: (argument_list (string) @import.module)) @import
 (#match? @_fn "^(require|require_relative)$"))
