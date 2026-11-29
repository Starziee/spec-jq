# L26-paths

Path expressions: `path(f)`, `getpath(p)`, `paths`, `paths(f)`, and path mode for `.`, `|`,
`,`, access, slices, iteration, calls, `as` and def (DESIGN.md "Path mode").

## What it implements

`src/eval/paths.js` registers the path evaluators of `Identity`, `Pipe`, `Comma`, `Index`,
`Slice`, `Iterate`, `Call`, `FuncDef` and `Bind`, and the builtins `path/1`, `getpath/1`,
`paths/0` and `paths/1`. It exports `getPath(value, path)` and `pathsOf(node, value, env)`
for the leaves below it (notably L28-setpath-del).

- `path(f)` evaluates `f` in path mode from the root pair `{path: [], value: input}` and
  yields each pair's path, raising `Invalid path expression with result <value>` for a
  pair that is no path.
- `Index` runs its key in value mode on the pair's value (outermost) and its target in
  path mode (fastest); a non-path pair raises `Invalid path expression near attempt to
  access element <key> of <value>` before any index is tried. `Slice` is the same, with
  the bounds outermost and the `{start, end}` object (an open end is `null`) appended as
  the key. `Iterate` raises `Invalid path expression near attempt to iterate through
  <value>` for a non-path pair. An optional step drops only its own `Cannot index` /
  `Cannot iterate` error; the invalid-path errors are not its own and still raise.
- `Call` runs a user def, a filter parameter or a jq-source builtin's body in path mode
  (its `$` arguments bound in value mode, as `callDefinition` does), runs a builtin's
  `paths` handler when it has one, and otherwise follows the identity rule on its
  value-mode outputs. `FuncDef` runs its rest in path mode under the def's environment.
  `Bind` runs its source in value mode on the pair's value and its body in path mode on
  the pair itself.
- `getpath(p)` walks the input with `indexValue`: a missing key or an out-of-range index
  gives `null`, a `null` intermediate gives `null`, indexing a value of the wrong type
  raises its `Cannot index` error, and a path that is not an array raises
  `Path must be specified as an array`. In path mode it appends the whole path it was
  given to the pair's path (a null pair stays null).
- `paths` enumerates every path but the root's, depth-first in `..` order. `paths(f)` is
  `path(.. | select(f))`: every subvalue, root first, is tried against `f` in value
  mode, and its path is yielded once for each truthy output of `f`, the root's empty
  path never yielded.

## The identity rule, as jq-1.8.2 has it

A node kind with no path evaluator of its own follows the identity rule in
`src/core/eval.js`. jq-1.8.2's `jv_identical` (src/jv.c) is pointer identity for the
allocated values (numbers, strings, arrays, objects) and value identity for the inline
constants (`null`, `true`, `false`): a value a node builds fresh is never the same
allocation as the input's, however equal it reads. So a freshly built number or string
(`path(.a | 1)`, `path(.a | (. + 0))`, `path(.a | (. + ""))`) is an invalid path
expression, while a fresh `null` or boolean (`path(.a | null)`, `path(.a | (1 == 1))`)
keeps the path, as does a `$name` of the value. This file's `Call` path evaluator keeps
the identity rule's value comparison for builtins without a `paths` handler, which is
what lets pass-through builtins such as `select` and `values` keep a path; a computing
builtin that returns a number equal to its input (for example `floor` on `1`) is the
one case that rule gets wrong, and it belongs to that builtin's leaf to fix with a
`paths` handler. All of this was checked against a jq-1.8.2 binary, not the local
jq 1.7, which truncates error messages shorter than jq-1.8.2's 30-byte buffer and must
never be the authority; every `<...>` here is `dumpTrunc`'s text.

## Tests

`test/L26-paths.test.js` covers the path evaluators, the optional steps, the
invalid-path errors, `paths` / `paths(f)`, `getpath` in both modes, and `getPath` /
`pathsOf` directly. It runs on the clean tree, so it uses only filters whose other
leaves have landed. The leaf's public examples that need L08-collections (`[paths]`)
or L20-map-select (`map`, `select`) pass against a locally patched copy of the tree
with throwaway implementations of those two leaves, never committed anywhere.
