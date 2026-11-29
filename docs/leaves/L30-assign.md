# L30-assign

Plain assignment `a = b`: one whole new value for each output of `b` (DESIGN.md "Path mode").

## What it implements

`src/eval/assign.js` registers the infix `=` (binding power 40, not associative, in
`src/core/syntax.js`) and the `Assign` node. `=` parses with `p.parseRight`, so `.a = 1 | .b = 2` is
`(.a = 1) | (.b = 2)` and `.a = 1, .b = 2` is a comma of two assignments, while `.a = .b = 1` is a
compile error.

- The left side is evaluated in path mode and its paths collected whole, before the right side runs at
  all: a path error, or a left side that is no path (`1 = 2` raises
  `Invalid path expression with result 1`), raises before any output. The paths come from
  `evaluatePaths` (core/eval.js) with the leaf's own `pathsOf`, which is L26-paths' `pathsOf`
  repeated here so the leaf stays loadable on the stub tree.
- For each output of the right side, evaluated on the input, every path is set to that output in turn,
  on one fresh copy of the input, and the copy is yielded — so `.[1,2] = (10, 20)` is `[0,10,10]` then
  `[0,20,20]`, and `.a = empty` yields nothing.
- A left side with no paths yields the input unchanged for each output of the right side:
  `1 | .a? = 5` is `1`, `1 | .a? = (5, 6)` is `1` twice, `1 | .a? = empty` is nothing.

## Setting one path

Setting a path is jq's setpath (src/jv_aux.c `jv_setpath`, `jv_set`, `jv_array_set`), repeated in this
file so the leaf does not depend on L28-setpath-del's `setPath`, which is a stub until that leaf lands;
the two agree on every case this leaf can reach. Each step copies its container, so no value is ever
changed in place.

- A string key on an object; a null current becomes an object, a missing key a null. A number key on
  an array; a null current becomes an array, padded with nulls to the index. Anything else is
  `Cannot index <type> with <type> (<key>)`, with the key's dump, as jq 1.8.2 words it.
- A number key is truncated toward zero, a negative one counted from the end: still negative is
  `Out of bounds negative array index`, NaN is `Cannot set array element at NaN index`, and past
  `(INT_MAX >> 2)` — 536870911, the CVE-2024-23337 limit — is `Array index too large`.
- A `{start, end}` slice key splices: the bounds are jq's `parse_slice` (as access.js ports it for
  reading — a missing or non-number bound is `Array/string slice indices must be integers`, a
  fractional end rounds up). At the end of a path the right side must be an array
  (`A slice of an array can only be assigned another array`); a string is
  `Cannot update string slices`; a null is an empty array. In the middle of a path the slice is read,
  the rest of the path set inside it, and the result spliced back.
- An array key on an array is `Cannot update field at array index of array`.
- The empty path replaces the whole input: `. = 5` is `5`.

## What it does not do

`|=`, `+=` and the other update-assignments are L29-update and L31-update-ops, not this leaf.
`setpath`, `delpaths`, `del` and `pick` are L28-setpath-del; this file's setter is private to it.
