# L24-destructure

Array and object patterns after `as`, in `reduce` and in `foreach` (DESIGN.md "Patterns").

## Syntax

- `. as [$a, $b] | ...` — element `i` is the value at index `i` of the value; a missing element binds `null`.
- `. as {$a, b: $c} | ...` — `{$a}` binds `$a` to the value at key `"a"`; `b: $c` binds `$c` to the value at key
  `"b"`. A missing key binds `null`.
- `{$name: p}` binds `$name` to the whole value at its key and matches the sub-pattern `p` against that same
  value, so `. as {$b: [$c, $d]}` binds `$b` to the array and `$c`, `$d` to its elements.
- Keys may be an identifier, a keyword (`{as: $kw}`), a string (`{"str": $str}`), or a parenthesised query
  (`{("e"+"x"+"p"): $exp}`), evaluated with the destructured value as `.`, once per output.
- Patterns nest: `[1, {c: 3}] as [$a, {c: $b}]`, `. as {$a, b: [$c, {$d}]}`.
- An empty pattern (`. as []`, `. as {}`) does not compile, and neither does a `(query)` key that folds to a
  constant that is not a string (`. as {(true): $foo}`), per DESIGN.md "The parser".

## Matching

An element or entry is the value at that index or key through L06-access's `indexValue`, so indexing `null`
gives `null` and a value of the wrong type raises jq's destructuring message `Cannot index <type> with <type>`,
with the key's value quoted only for a string key (`Cannot index number with string ("a")`, but `Cannot index
number with number`).

## Files

- `src/eval/patterns.js` — the `pattern` syntax entries for `[` and `{`, the `ArrayPattern` / `ObjectPattern`
  matchers, and the constant-fold check for `(query)` keys.
- `test/L24-destructure.test.js` — unit tests (the public examples need L08-collections, L10-multiplicative and
  L22-foreach in their bodies, so they are verified in the layered check, not here).
