# Ruby tree-sitter queries

`definitions.scm`, `imports.scm` and `references.scm` are loaded by `src/spec/queries.ts`
and run by the generic engine in `packages/treesitter`.

## Attribution

The base definition and call patterns are adapted from `queries/tags.scm` of
[tree-sitter-ruby](https://github.com/tree-sitter/tree-sitter-ruby), distributed under the
MIT licence. Reopened class/module constant paths, `require`/`require_relative`, mixin
`include`/`extend`/`prepend`, `super` resolution, Rails/Zeitwerk heuristics and the
bare-identifier local-assignment rule were added for RepoAtlas.

## Deployment

The `.scm` files are read from disk at run time. A bundled server must copy this folder
next to the bundle and set `RUBY_QUERIES_DIR` to it (see `src/spec/queries.ts`).
