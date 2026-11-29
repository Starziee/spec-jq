// L30-assign: plain assignment `a = b`. The behaviour tests need path mode (L26-paths) and its parents, so
// they run on the layered tree (L26 branch + this leaf), not on the clean tree, where L26 is a stub and path
// mode falls back to the identity rule; only the parse tests at the end run on the clean tree too. The cases
// that need L08-collections or L20-map-select are the leaf's public examples ex6 and ex11, measured with the
// runner instead; ex6's slice logic is covered here with slice RHSs, which need no collections leaf.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';
import { compile } from '../src/compile.js';
import { canonical } from '../tools/canon.mjs';

const run = (filter, input) => [...jq(filter, input)];
// Compare as the check does: tools/canon.mjs sorts object keys, so key order never matters.
const eq = (filter, input, expected) =>
  assert.equal(canonical(run(filter, input)), canonical(expected));
const fails = (filter, input, value) =>
  assert.throws(() => run(filter, input), (e) => e.name === 'JqError' && e.value === value);

test('assignment to a field, an index and a nested path', () => {
  eq('.message = "goodbye"', { message: 'hello' }, [{ message: 'goodbye' }]);
  eq('.foo = .bar', { bar: 42 }, [{ foo: 42, bar: 42 }]);
  eq('.a = .a + 1', { a: 1 }, [{ a: 2 }]);
  eq('.[2][3] = 1', [4], [[4, null, [null, null, null, 1]]]);
  eq('.foo[2].bar = 1', { foo: [11], bar: 42 }, [
    { foo: [11, null, { bar: 1 }], bar: 42 },
  ]);
  eq('.a = 1', null, [{ a: 1 }]);
  eq('.a.b = 1', null, [{ a: { b: 1 } }]);
  eq('.[0] = 1', null, [[1]]);
  eq('.[0][1] = 5', null, [[[null, 5]]]);
  eq('.a[0] = 5', null, [{ a: [5] }]);
  eq('.a[0].b = 1', {}, [{ a: [{ b: 1 }] }]);
});

test('negative, float and out-of-range indices', () => {
  eq('.[-1] = 5', [0, 1, 2], [[0, 1, 5]]);
  eq('.[-2] = 5', [0, 1, 2], [[0, 5, 2]]);
  eq('.[1.9] = 5', [0, 1], [[0, 5]]);
  eq('.[-1.5] = 9', [0, 1, 2], [[0, 1, 9]]);
  eq('.[5] = 1', [0], [[0, null, null, null, null, 1]]);
  fails('.foo[-1] = 0', null, 'Out of bounds negative array index');
  fails('.foo[-2] = 0', null, 'Out of bounds negative array index');
  fails('.[-1] = 5', null, 'Out of bounds negative array index');
  fails('.[999999999] = 0', null, 'Array index too large');
  fails('.[536870912] = 5', null, 'Array index too large');
  fails('.[1e20] = 5', [0, 1, 2], 'Array index too large');
  fails('.[(1e999 - 1e999)] = 5', [0, 1], 'Cannot set array element at NaN index');
  fails('.[(1e999 - 1e999)] = 5', null, 'Cannot set array element at NaN index');
});

test('one output per output of the right side, every path set to it', () => {
  eq('.a = (1, 2)', { a: 0 }, [{ a: 1 }, { a: 2 }]);
  eq('.[1,2] = (10, 20)', [0, 1, 2], [[0, 10, 10], [0, 20, 20]]);
  eq('.[1,2] = 10', [0, 1, 2], [[0, 10, 10]]);
  eq('.a = empty', { a: 0 }, []);
  eq('.[] = 1', [1, 2], [[1, 1]]);
  eq('.[] = (1, 2)', [1, 2], [[1, 1], [2, 2]]);
  eq('. = 5', { a: 1 }, [5]);
  eq('. = (1, 2)', { a: 1 }, [1, 2]);
  eq('.a = 1, .b = 2', { a: 0, b: 0 }, [{ a: 1, b: 0 }, { a: 0, b: 2 }]);
  eq('.a = .b | .c', { a: 0, b: 1, c: 0 }, [0]);
  eq('.a = .b', { b: 1, a: 0 }, [{ a: 1, b: 1 }]);
});

test('paths are collected before the right side runs, and applied in order', () => {
  eq('try (((.a, error("boom")) = (1, 2))) catch .', { a: 1 }, ['boom']);
  eq('try (.a = error("e")) catch .', {}, ['e']);
  eq('(.a.b, .a) = 1', {}, [{ a: 1 }]);
  fails('(.a, .a.b) = 1', {}, 'Cannot index number with string ("b")');
  eq('(.a, .a) = (5, 6)', { a: 1 }, [{ a: 5 }, { a: 6 }]);
  eq('.a = 1', { a: 0 }, [{ a: 1 }]);
  eq('.[1,2] = (10, 20)', [0, 1, 2], [[0, 10, 10], [0, 20, 20]]);
  eq('def x: .[1,2]; x = 10', [0, 1, 2], [[0, 10, 10]]);
  eq('(.a as $x | .b) = "b"', { a: null, b: null }, [{ a: null, b: 'b' }]);
});

test('no paths yields the input unchanged, once per output of the right side', () => {
  eq('.a? = 5', 1, [1]);
  eq('.a? = (5, 6)', 1, [1, 1]);
  eq('.[]? = 5', 1, [1]);
  eq('(empty) = 5', { a: 1 }, [{ a: 1 }]);
  eq('.a? = empty', 1, []);
  // `.[{}] = 0` (public example ex14, "Array/string slice indices must be integers", suppressed by `?`) needs
  // L08-collections for the `{}` literal, so it is measured with the runner once that leaf lands, not here.
  fails('1 = 2', null, 'Invalid path expression with result 1');
});

test('slice assignment splices, on arrays only', () => {
  eq('.[2:4] = .[0:0]', [0, 1, 2, 3, 4, 5, 6, 7], [[0, 1, 4, 5, 6, 7]]);
  eq('.[2:4] = .[6:8]', [0, 1, 2, 3, 4, 5, 6, 7], [[0, 1, 6, 7, 4, 5, 6, 7]]);
  eq('.[1:2] = .[0:4]', [0, 1, 2], [[0, 0, 1, 2, 2]]);
  eq('.[2:2] = .[0:1]', [0, 1, 2], [[0, 1, 0, 2]]);
  eq('.[5:9] = .[0:1]', [0, 1, 2], [[0, 1, 2, 0]]);
  eq('.[-5:-1] = .[2:3]', [0, 1, 2], [[2, 2]]);
  eq('.[1.5:3.5] = .[0:1]', [0, 1, 2, 3, 4], [[0, 0, 4]]);
  eq('.[-2:] = .[0:1]', [0, 1, 2, 3, 4], [[0, 1, 2, 0]]);
  eq('.[0:1] = .[0:0]', [0, 1, 2], [[1, 2]]);
  fails('.[0:1] = .[0:0]', null, 'A slice of an array can only be assigned another array');
  fails('.[0:2] = .[0:0]', null, 'A slice of an array can only be assigned another array');
  eq('.a[0:1] = .a[2:3]', { a: [0, 1, 2] }, [{ a: [2, 1, 2] }]);
  fails('.[1:2] = 5', [0, 1, 2], 'A slice of an array can only be assigned another array');
  fails('.[0:2] = "ab"', null, 'A slice of an array can only be assigned another array');
  eq('try ("foobar" | .[1.5:3.5] = "xyz") catch .', null, ['Cannot update string slices']);
  fails('"foobar" | .[1:2] = "xy"', null, 'Cannot update string slices');
});

test('a slice in the middle of a path recurses into it', () => {
  eq('.[1:3].[0] = 9', [0, 1, 2, 3], [[0, 9, 2, 3]]);
  eq('.[1:3].[1] = 9', [0, 1, 2, 3], [[0, 1, 9, 3]]);
  eq('.[1:3].[5] = 9', [0, 1, 2, 3], [[0, 1, 2, null, null, null, 9, 3]]);
  eq('.[0:0].[0] = 9', [0, 1, 2], [[9, 0, 1, 2]]);
  eq('.[0:2].[0] = 9', null, [[9]]);
  eq('def f: .[1:3]; (f | .[0:1]) = .[0:1]', [0, 1, 2, 3], [[0, 0, 2, 3]]);
  eq('.a[1:3].[0] = 9', { a: [0, 1, 2, 3] }, [{ a: [0, 9, 2, 3] }]);
});

test('type errors of the path being set', () => {
  fails('.a.b = 1', { a: 5 }, 'Cannot index number with string ("b")');
  fails('.a.b = 1', { a: 'x' }, 'Cannot index string with string ("b")');
  fails('.a.b = 1', { a: true }, 'Cannot index boolean with string ("b")');
  fails('.a[0] = 1', { a: 5 }, 'Cannot index number with number (0)');
  fails('.a[0] = 1', { a: 'x' }, 'Cannot index string with number (0)');
  fails('.a = 1', [0], 'Cannot index array with string ("a")');
  fails('.[0] = 1', {}, 'Cannot index object with number (0)');
  fails('.[0] = 1', true, 'Cannot index boolean with number (0)');
  fails('.[1] = 1', 'ab', 'Cannot index string with number (1)');
  fails('.[.[0:1]] = 1', [], 'Cannot update field at array index of array');
  fails('.[.[0:1]] = 1', [[1], 2], 'Cannot update field at array index of array');
  fails('.[1] = 1', {}, 'Cannot index object with number (1)');
  eq('.a.b = 1', { a: null }, [{ a: { b: 1 } }]);
  eq('.a[0] = 1', { a: null }, [{ a: [1] }]);
});

test('the input is never changed in place', () => {
  const input = { a: { b: 1 }, c: [1, 2] };
  eq('.a.b = 9', input, [{ a: { b: 9 }, c: [1, 2] }]);
  assert.deepEqual(input, { a: { b: 1 }, c: [1, 2] });
  eq('.[1,2] = (10, 20)', [0, 1, 2], [[0, 10, 10], [0, 20, 20]]);
  eq('.[1,2] = (10, 20)', [0, 1, 2], [[0, 10, 10], [0, 20, 20]]);
});

test('the parser: `=` binds looser than `|` and `,`, and is not associative', () => {
  assert.deepEqual(compile('.a = 1'), {
    kind: 'Assign',
    left: { kind: 'Index', target: { kind: 'Identity' }, key: { kind: 'Literal', value: 'a' } },
    right: { kind: 'Literal', value: 1 },
  });
  assert.equal(compile('.a = 1 | .b = 2').kind, 'Pipe');
  assert.equal(compile('.a = 1, .b = 2').kind, 'Comma');
  assert.equal(compile('.a = (.b = 1)').right.kind, 'Assign');
  assert.throws(() => compile('.a = .b = 1'), (e) => e.name === 'JqCompileError');
  assert.throws(() => compile('.a = 1 = 2'), (e) => e.name === 'JqCompileError');
});
