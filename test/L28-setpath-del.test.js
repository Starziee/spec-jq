// L28-setpath-del: setpath(p; v) and delpaths(ps), and jq's messages for them. These tests run on the clean
// tree, so they use only filters whose other leaves have landed: the path arrays are built in JavaScript (array
// construction is L08-collections) and the del(f)/pick(f) cases that need L26-paths live in
// test/L28-setpath-del-paths.test.js, measured against a locally layered tree (see the leaf's report). Object
// results are compared as JSON text: this tree's objects carry a null prototype, which deepStrictEqual would
// refuse against a literal's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';
import { deletePaths, setPath } from '../src/eval/setpath.js';

const run = (filter, input) => [...jq(filter, input)];
const text = (value) => JSON.stringify(value);
const fails = (filter, input, value) =>
  assert.throws(() => run(filter, input), (e) => e.name === 'JqError' && e.value === value);

test('setpath builds what is missing, leaves the input alone', () => {
  assert.equal(text(setPath({ bar: 42, foo: ['a', 'b', 'c', 'd'] }, ['foo', 1], 20)),
    '{"bar":42,"foo":["a",20,"c","d"]}');
  assert.equal(text(setPath({ bar: false }, ['foo', 1], 20)), '{"bar":false,"foo":[null,20]}');
  assert.equal(text(setPath(null, ['a', 'b', 2], 7)), '{"a":{"b":[null,null,7]}}');
  assert.deepEqual(setPath([0], [-1], 1), [1]);
  assert.equal(text(setPath(null, [], 5)), '5');
  assert.equal(text(setPath({ a: 1 }, [], 5)), '5');
  assert.deepEqual(setPath([0, 0, 0], [1.9], 9), [0, 9, 0]);
  assert.deepEqual(setPath([0, 1, 2, 3], [{ start: 1, end: 3 }], [9, 9, 9]), [0, 9, 9, 9, 3]);
  const input = { a: [1, 2] };
  assert.equal(text(setPath(input, ['a', 0], 9)), '{"a":[9,2]}');
  assert.deepEqual(input, { a: [1, 2] });
});

test('setpath errors, as jq raises them', () => {
  assert.throws(() => setPath({}, 'x', 1), (e) => e.value === 'Path must be specified as an array');
  assert.throws(() => setPath({ hi: 'hello' }, [1], 1),
    (e) => e.value === 'Cannot index object with number (1)');
  assert.throws(() => setPath([], [[1]], 1),
    (e) => e.value === 'Cannot update field at array index of array');
  assert.throws(() => setPath([1, 2, 3], [-200], 1),
    (e) => e.value === 'Out of bounds negative array index');
  assert.throws(() => setPath('xy', [{ start: 0, end: 1 }], [9]),
    (e) => e.value === 'Cannot update string slices');
  assert.throws(() => setPath([0, 1], [{ start: 0, end: 1 }], 1),
    (e) => e.value === 'A slice of an array can only be assigned another array');
  assert.throws(() => setPath([1], [Number.NaN], 9),
    (e) => e.value === 'Cannot set array element at NaN index');
  assert.throws(() => setPath(null, new Array(10001).fill('a'), 1),
    (e) => e.value === 'Path too deep');
  assert.throws(() => setPath(null, [true], 1),
    (e) => e.value === 'Cannot index null with boolean (true)');
  fails('setpath("x"; 5)', null, 'Path must be specified as an array');
});

test('delpaths deletes longest down, leaves the input alone', () => {
  assert.deepEqual(deletePaths([0, 1, 2, 3, 4, 5, 6, 7], [[2], [0]]), [1, 3, 4, 5, 6, 7]);
  assert.deepEqual(deletePaths([3, 2, 1], [[2], [0]]), [2]);
  assert.deepEqual(deletePaths([3, 2, 1], [[0], [2]]), [2]);
  assert.deepEqual(deletePaths([1, 2, 3], [[-200]]), [1, 2, 3]);
  assert.equal(text(deletePaths({ a: { b: 1, c: 2 }, d: 3 }, [['a', 'b'], ['d']])), '{"a":{"c":2}}');
  assert.equal(text(deletePaths({ a: { b: 1, c: 2 }, d: 3 }, [['a'], ['a', 'b']])), '{"d":3}');
  assert.deepEqual(deletePaths([0, 1, 2, 3, 4, 5, 6, 7], [[{ start: 2, end: 4 }]]), [0, 1, 4, 5, 6, 7]);
  assert.equal(text(deletePaths({ a: 1 }, [['x', 'y']])), '{"a":1}');
  assert.equal(text(deletePaths({ a: 1 }, [])), '{"a":1}');
  assert.equal(text(deletePaths({ a: 1 }, [[]])), 'null');
  const input = [0, 1, 2];
  assert.deepEqual(deletePaths(input, [[1]]), [0, 2]);
  assert.deepEqual(input, [0, 1, 2]);
});

test('delpaths errors, as jq raises them', () => {
  assert.throws(() => deletePaths({}, 0), (e) => e.value === 'Paths must be specified as an array');
  assert.throws(() => deletePaths({}, [0]),
    (e) => e.value === 'Path must be specified as array, not number');
  assert.throws(() => deletePaths({ a: 1 }, [[0]]),
    (e) => e.value === 'Cannot delete number field of object');
  assert.throws(() => deletePaths([1, 2], [['a']]),
    (e) => e.value === 'Cannot delete string element of array');
  assert.throws(() => deletePaths(5, [[0]]), (e) => e.value === 'Cannot delete fields from number');
  assert.throws(() => deletePaths({ a: 5 }, [['a', 'b']]),
    (e) => e.value === 'Cannot delete fields from number');
  assert.throws(() => deletePaths({}, [new Array(10001).fill('a')]),
    (e) => e.value === 'Path too deep');
  assert.deepEqual(run('try delpaths(0) catch .', {}), ['Paths must be specified as an array']);
});
