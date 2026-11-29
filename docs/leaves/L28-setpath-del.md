# L28-setpath-del

`setpath(p; v)`, `delpaths(ps)`, `del(f)` and `pick(f)` (DESIGN.md "Leaves"). It
exports `setPath(value, path, x)` and `deletePaths(value, paths)` for the leaves
below it (notably L29-update and L30-assign).

## What it implements

`src/eval/setpath.js` ports jq-1.8.2's `jv_setpath`, `jv_delpaths`, `jv_set` and
`jv_dels` (src/jv_aux.c), with `jv_get` from L06-access (`indexValue`), jq's total
order from L11-compare (`compare`, `equals`), and the path evaluation of `del(f)`
and `pick(f)` from L26-paths (`pathsOf`, `getPath`). A value is never mutated:
every step builds a new container.

- `setpath(p; v)` is `setPath`: a path that is no array raises
  `Path must be specified as an array`, one longer than 10000 `Path too deep`, an
  empty path returns the value. Each step reads the child with `jv_get`, makes the
  slot with `jv_set` of `null`, then sets the recursively set child back; a slice
  head takes no slot, it replaces the slice of the value it gets. The walk is
  iterative, so a path of any allowed depth cannot overflow the stack.
- `jv_set`: a string key on an object or `null` (`null` becomes an object), a
  number key on an array or `null` (`null` becomes an array, a negative index
  counts from the end, out of range extends with `null`s, `NaN` raises
  `Cannot set array element at NaN index`), a slice key on an array or `null`
  (`null` becomes an array; the value must be an array, spliced in), a slice key
  on a string raises `Cannot update string slices`, anything else raises
  `Cannot update field at <key kind> index of <type>`. Slice bounds are jq's
  `parse_slice`, including the end rounded up when it is not whole.
- `delpaths(ps)` is `deletePaths`: the paths are sorted in jq's order, each
  checked to be an array (`Path must be specified as array, not <kind>`) and no
  deeper than 10000; none deletes nothing, an empty path deletes everything
  (`null`); the rest go through `delpaths_sorted`, longest down: at each level
  the keys a path ends on are gathered and deleted together by `jv_dels`, the
  deeper ones recursed into first, a `null` intermediate skipped. `jv_dels`
  drops array indices (negative ones counted from the end, `NaN` and out-of-range
  ones ignored) and slice spans in one pass, and object keys one by one.
- `del(f)` is `delpaths([path(f)])`: every path of `f`, collected before
  anything is deleted. `pick(f)` is jq's `builtin.jq` definition: the input's
  value at each path of `f`, set into `null` in `f`'s order.
- `setpath`, `delpaths` are `fn` builtins (one output per argument tuple, the
  first argument varying fastest, as `argCombos` does); `del` and `pick` are
  `gen` builtins over `pathsOf`. None of the four has a `paths` handler: in path
  mode they follow the identity rule, as DESIGN.md "Builtins" has it for every
  builtin but `getpath`, `recurse` and `..`, `first`, `last`, `nth`, `limit` and
  `skip`.

## Tests

`test/L28-setpath-del.test.js` covers `setPath` and `deletePaths` directly
(the path arrays are built in JavaScript, since array construction is
L08-collections) and the two error cases reachable without one; it runs on the
clean tree. `test/L28-setpath-del-paths.test.js` covers `del(f)` and `pick(f)`
through `jq()`; it needs L26-paths, so it runs on a tree with that leaf layered
in. The leaf's public examples that need L08-collections (`[paths]`,
`[1]`, `["ok", ...]`) or L20-map-select (`map`) pass only once those leaves
land, like the L26 leaf's own examples.
