# C# tree-sitter queries

`definitions.scm`, `imports.scm` and `references.scm` are loaded by `src/spec/queries.ts`
and run by the generic engine in `packages/treesitter`. Capture conventions are described
in `packages/treesitter/README.md`.

## Attribution

The initial definition and heritage concepts were inspired by `queries/tags.scm` of
[tree-sitter-c-sharp](https://github.com/tree-sitter/tree-sitter-c-sharp), which is
distributed under the MIT licence (Copyright (c) 2014-2023 Max Brunsfeld, Damien Guard,
Amaan Qureshi, and contributors). The namespace-aware definitions, `using` directive
patterns, constructor initializers, conditional-access calls and type-reference extraction
were written for RepoAtlas.

## What is handled in `postProcess`

- `this.M()` / `base.M()` (`this`/`base` are unnamed tokens in `member_access_expression`),
  `: this(...)` / `: base(...)` constructor initializers, `u?.M()` conditional access calls,
  and target-typed `new(...)` (`implicit_object_creation_expression`).
- Type references (fields, properties, parameters, return types, locals, generics, casts,
  `is`/`as` patterns, `typeof`, attributes).
- Definition metadata: enclosing namespace (`cs.namespace`), partial flag (`partial`),
  kind (`struct`/`record`/`enum`), visibility, static/abstract, parameter types, return
  types, field/property types, and test attribute detection.

## Deployment

The `.scm` files are read from disk at run time. A bundled server must copy this folder
next to the bundle and set `CSHARP_QUERIES_DIR` to it (see `src/spec/queries.ts`).
