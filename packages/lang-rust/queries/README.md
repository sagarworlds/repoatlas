# Rust tree-sitter queries

`definitions.scm`, `imports.scm` and `references.scm` are loaded by `src/spec/queries.ts`
and run by the generic engine in `packages/treesitter`.

## Attribution

The base definition and call patterns are adapted from `queries/tags.scm` of
[tree-sitter-rust](https://github.com/tree-sitter/tree-sitter-rust), distributed under the
MIT licence. Module-scoped functions, `impl` method attachment, flattened `use` trees,
`struct_expression` instantiation, `trait` bounds and `#[test]`/`#[cfg(test)]` detection
were added for RepoAtlas.

## Deployment

The `.scm` files are read from disk at run time. A bundled server must copy this folder
next to the bundle and set `RUST_QUERIES_DIR` to it (see `src/spec/queries.ts`).
