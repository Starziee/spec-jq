// L54-split-join: split(s) on a plain string separator and join(s).
// Note: the public examples that wrap their result in `[...]` need L08-collections, which has not landed in
// this head, so they are covered here through their inner filters instead; the runner checks the full form.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';

const run = (filter, input) => [...jq(filter, input)];
const fails = (filter, input, value) => assert.throws(() => run(filter, input), (e) => e.name === 'JqError' && e.value === value);

test('split on a plain string separator', () => {
  assert.deepEqual(run('split(",")', 'a,b,c'), [['a', 'b', 'c']]);
  assert.deepEqual(run('split(", ")', 'a,b, c, d, e,f'), [['a,b', 'c', 'd', 'e,f']]);
  assert.deepEqual(run('split(",")', 'a,b,'), [['a', 'b', '']]);
  assert.deepEqual(run('split(",")', ',a'), [['', 'a']]);
  assert.deepEqual(run('split(";")', 'a,b'), [['a,b']]);
  assert.deepEqual(run('split("aa")', 'aaa'), [['', 'a']]);
  assert.deepEqual(run('split("abc")', 'abc'), [['', '']]);
  assert.deepEqual(run('split("x")', 'xaxbx'), [['', 'a', 'b', '']]);
});

test('split of an empty input, and of an empty separator', () => {
  assert.deepEqual(run('split(",")', ''), [[]]);
  assert.deepEqual(run('split("")', ''), [[]]);
  assert.deepEqual(run('split("")', 'abc'), [['a', 'b', 'c']]);
  assert.deepEqual(run('split("")', 'a\u{1F600}b'), [['a', '\u{1F600}', 'b']]);
  assert.deepEqual(run('split("")', '\u{1F600}\u{1F600}'), [['\u{1F600}', '\u{1F600}']]);
  assert.deepEqual(run('split("")', 'a'), [['a']]);
});

test('split needs two strings', () => {
  fails('split(",")', 1, 'split input and separator must be strings');
  fails('split(",")', null, 'split input and separator must be strings');
  fails('split(",")', true, 'split input and separator must be strings');
  fails('split(",")', ['a'], 'split input and separator must be strings');
  fails('split(",")', {}, 'split input and separator must be strings');
  fails('split(1)', 'a,b', 'split input and separator must be strings');
  fails('split(null)', 'a,b', 'split input and separator must be strings');
  fails('split(length)', 'a,b', 'split input and separator must be strings');
});

test('split with a separator of several outputs', () => {
  assert.deepEqual(run('split("," , ";")', 'a,b;c'), [['a', 'b;c'], ['a,b', 'c']]);
});

test('join joins with the separator between elements', () => {
  assert.deepEqual(run('join(",")', ['a', 'b', 'c', 'd']), ['a,b,c,d']);
  assert.deepEqual(run('join(",","/")', ['a', 'b', 'c', 'd']), ['a,b,c,d', 'a/b/c/d']);
  assert.deepEqual(run('join(",")', []), ['']);
  assert.deepEqual(run('join("")', ['a', 'b']), ['ab']);
  assert.deepEqual(run('join("ab")', ['x', 'y']), ['xaby']);
  assert.deepEqual(run('join("," , "-")', ['a', 'b']), ['a,b', 'a-b']);
});

test('join writes null as empty and scalars as their text', () => {
  assert.deepEqual(run('join(",")', ['1', 2, true, false, 3.4]), ['1,2,true,false,3.4']);
  assert.deepEqual(run('join(",")', [null]), ['']);
  assert.deepEqual(run('join(",")', [null, null]), [',']);
  assert.deepEqual(run('join(",")', [null, null, null]), [',,']);
  assert.deepEqual(run('join(",")', ['a', null]), ['a,']);
  assert.deepEqual(run('join(",")', [null, 'a']), [',a']);
  assert.deepEqual(run('join(",")', [0]), ['0']);
  assert.deepEqual(run('join(",")', [-0]), ['-0']);
  assert.deepEqual(run('join(",")', [1e100]), ['1e+100']);
  assert.deepEqual(run('join(",")', [0.1]), ['0.1']);
});

test('join walks object values, and a non-iterable input errors', () => {
  assert.deepEqual(run('join(",")', { a: 1, b: 2 }), ['1,2']);
  assert.deepEqual(run('join(",")', {}), ['']);
  assert.deepEqual(run('join(",")', { a: null }), ['']);
  fails('join(",")', null, 'Cannot iterate over null (null)');
  fails('join(",")', 1, 'Cannot iterate over number (1)');
  fails('join(",")', 'ab', 'Cannot iterate over string ("ab")');
  fails('join(",")', true, 'Cannot iterate over boolean (true)');
});

test('join of a container element raises the addition error', () => {
  fails('join(",")', [{}], 'string ("") and object ({}) cannot be added');
  fails('join(",")', [[]], 'string ("") and array ([]) cannot be added');
  fails('join(",")', ['a', {}], 'string ("a,") and object ({}) cannot be added');
  fails('join(",")', ['1', '2', { a: { b: { c: 33 } } }], 'string ("1,2,") and object ({"a":{"b":{"c":33}}}) cannot be added');
  fails('join(",")', ['1', '2', [3, 4, 5]], 'string ("1,2,") and array ([3,4,5]) cannot be added');
  fails('join(",")', [[1, 2]], 'string ("") and array ([1,2]) cannot be added');
});

test('join of one element never touches the separator', () => {
  assert.deepEqual(run('join(1)', ['a']), ['a']);
  assert.deepEqual(run('join(1)', []), ['']);
  assert.deepEqual(run('join(null)', ['a', 'b']), ['ab']);
  assert.deepEqual(run('join(1)', [null]), ['']);
  fails('join(1)', ['a', 'b'], 'string ("a") and number (1) cannot be added');
  fails('join(.[0:1])', ['a', 'b'], 'string ("a") and array (["a"]) cannot be added');
  fails('join(true)', ['a', 'b'], 'string ("a") and boolean (true) cannot be added');
});

test('the public examples, through their inner filters', () => {
  assert.deepEqual(run('.[] | join("a")', [[], [''], ['', ''], ['', '', '']]), ['', '', 'a', 'aa']);
  assert.deepEqual(run('.[] | split(", ")', ['a,b, c, d, e,f', ', a,b, c, d, e,f, ']), [['a,b', 'c', 'd', 'e,f'], ['', 'a,b', 'c', 'd', 'e,f', '']]);
  assert.deepEqual(run('.[] | join(",")', [[], [null], [null, null], [null, null, null]]), ['', '', ',', ',,']);
  assert.deepEqual(run('.[] | join(",")', [['a', null], [null, 'a']]), ['a,', ',a']);
  assert.deepEqual(run('try join(",") catch .', ['1', '2', { a: { b: { c: 33 } } }]), ['string ("1,2,") and object ({"a":{"b":{"c":33}}}) cannot be added']);
  assert.deepEqual(run('try join(",") catch .', ['1', '2', [3, 4, 5]]), ['string ("1,2,") and array ([3,4,5]) cannot be added']);
});
