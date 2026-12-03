# PHP tree-sitter queries

`definitions.scm`, `imports.scm` and `references.scm` are loaded by `src/spec/queries.ts`
and run by the generic engine in `packages/treesitter`.

## Attribution

The base definition and call patterns are adapted from `queries/tags.scm` of
[tree-sitter-php](https://github.com/tree-sitter/tree-sitter-php), distributed under the
MIT licence. Namespace-aware definitions, grouped/aliased `use` flattening, `$this`/
`self`/`static`/`parent` resolution, trait `use`, nullsafe calls and `composer.json` PSR-4
mapping were added for RepoAtlas.

## Deployment

The `.scm` files are read from disk at run time. A bundled server must copy this folder
next to the bundle and set `PHP_QUERIES_DIR` to it (see `src/spec/queries.ts`).
