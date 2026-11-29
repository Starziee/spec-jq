// L24-destructure: array and object patterns after `as`, in reduce and in foreach. The public examples need
// L08-collections (array/object construction in their bodies) and L22-foreach / L10-multiplicative, so those are
// covered by the layered (/tmp) check, not here: these tests use only landed leaves plus this leaf.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';

const run = (filter, input) => JSON.parse(JSON.stringify([...jq(filter, input)]));
const fails = (filter, input, value) =>
  assert.throws(() => run(filter, input), (e) => e.name === 'JqError' && e.value === value);
const wontCompile = (filter) =>
  assert.throws(() => run(filter, null), (e) => e.name === 'JqCompileError');

test('array patterns bind by index, missing elements are null', () => {
  assert.deepEqual(run('. as [$a, $b] | $b, $a', [1]), [null, 1]);
  assert.deepEqual(run('. as [$a, $b] | $b, $a', [1, 2, 3]), [2, 1]);
  assert.deepEqual(run('. as [$a] | $a', null), [null]);
  assert.deepEqual(run('.[] as [$a, $b] | $b, $a', [[1], [1, 2, 3]]), [null, 1, 2, 1]);
});

test('object patterns bind by key, missing keys are null', () => {
  assert.deepEqual(run('. as {$a, b: $b} | $a, $b', { a: 1, b: 2 }), [1, 2]);
  assert.deepEqual(run('. as {$a, $b} | $a, $b', { a: 1 }), [1, null]);
  assert.deepEqual(run('. as {$a} | $a', null), [null]);
  assert.deepEqual(run('. as {as: $kw, "str": $str, ("e"+"x"+"p"): $exp} | $kw, $str, $exp',
    { as: 1, str: 2, exp: 3 }), [1, 2, 3]);
});

test('a $name entry also binds the whole value at its key, then the sub-pattern matches it', () => {
  assert.deepEqual(run('. as {$a, $b: [$c, $d]} | $a, $c, $d',
    { a: 1, b: [2, { d: 3 }] }), [1, 2, { d: 3 }]);
  assert.deepEqual(run('. as {$a, $b: [$c, $d]} | $b',
    { a: 1, b: [2, { d: 3 }] }), [[2, { d: 3 }]]);
  assert.deepEqual(run('. as {$a: $b} | $a, $b', { a: 5 }), [5, 5]);
});

test('patterns nest', () => {
  assert.deepEqual(run('. as [$a, {c: $b, b: $c}] | $a, $b, $c', [1, { c: 3, d: 4 }]), [1, 3, null]);
  assert.deepEqual(run('. as {$a, b: [$c, {$d}]} | $a, $c, $d', { a: 1, b: [2, { d: 3 }] }), [1, 2, 3]);
  assert.deepEqual(run('. as [[$a], $b] | $a, $b', [[9], 8]), [9, 8]);
});

test('a pattern shadows an outer $name, and $name re-binds', () => {
  assert.deepEqual(run('. as $i | . as [$i] | $i', [0]), [0]);
  assert.deepEqual(run('. as [$i] | . as $i | $i', [0]), [[0]]);
});

test('patterns work in reduce', () => {
  assert.deepEqual(run('reduce .[] as [$i, {j: $j}] (0; . + $i - $j)',
    [[2, { j: 1 }], [5, { j: 3 }], [6, { j: 4 }]]), [5]);
});

test('a computed key is evaluated with the destructured value as input, once per output', () => {
  assert.deepEqual(run('. as {(.a): $x} | $x', { a: 'b', b: 7 }), [7]);
  assert.deepEqual(run('. as {("a", "b"): $x} | $x', { a: 1, b: 2 }), [1, 2]);
});

test('indexing the wrong type raises jq\'s destructuring message', () => {
  fails('. as [$a] | $a', 5, 'Cannot index number with number');
  fails('. as {$a} | $a', 5, 'Cannot index number with string ("a")');
  fails('. as [$a] | $a', 'abc', 'Cannot index string with number');
  fails('. as {$a} | $a', [1, 2], 'Cannot index array with string ("a")');
  fails('. as {(.a): $x} | $x', { a: 1 }, 'Cannot index object with number');
  fails('. as {(.b): $x} | $x', { a: 1 }, 'Cannot index object with null');
});

test('empty patterns and constant non-string keys do not compile', () => {
  wontCompile('. as [] | null');
  wontCompile('. as {} | null');
  wontCompile('. as {(true): $foo} | $foo');
  wontCompile('. as {(1): $foo} | $foo');
  wontCompile('. as {(null): $foo} | $foo');
  wontCompile('. as {(1 + 1): $foo} | $foo');
  wontCompile('. as {a} | .');
  wontCompile('. as {"a"} | .');
});

test('a constant key that folds to a string compiles; a non-folded key is checked when it runs', () => {
  assert.deepEqual(run('. as {("a" + "b"): $x} | $x', { ab: 9 }), [9]);
  fails('. as {(-1): $x} | $x', { a: 1 }, 'Cannot index object with number');
});
