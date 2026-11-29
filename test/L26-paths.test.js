// L26-paths: path(f), getpath(p), paths, paths(f), and path mode for `.`, `|`, `,`, access, slices, iteration,
// calls, `as` and def. These tests run on the clean tree, so they use only filters whose other leaves have
// landed; the cases that need L08-collections or L20-map-select are the leaf's public examples, measured
// against a locally patched tree (see the leaf's report) and not repeated here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';
import { compile } from '../src/compile.js';
import { Env } from '../src/core/env.js';
import { getPath, pathsOf } from '../src/eval/paths.js';

const run = (filter, input) => [...jq(filter, input)];
const fails = (filter, input, value) =>
  assert.throws(() => run(filter, input), (e) => e.name === 'JqError' && e.value === value);
const text = (filter, input) => JSON.stringify(run(filter, input));

test('path(f) over access, pipes, commas and iteration', () => {
  assert.deepEqual(run('path(.foo[0,1])', null), [['foo', 0], ['foo', 1]]);
  assert.deepEqual(run('path(.)', 42), [[]]);
  assert.deepEqual(run('path(.a[path(.b)[0]])', { a: { b: 0 } }), [['a', 'b']]);
  assert.deepEqual(run('path(.[] | .a)', [{ a: 1 }, { a: 2 }]), [[0, 'a'], [1, 'a']]);
  assert.deepEqual(run('path(.a, .b)', { a: 1, b: 2 }), [['a'], ['b']]);
  assert.deepEqual(run('path(.[0,1] | .a)', [{ a: 1 }, { a: 2 }]), [[0, 'a'], [1, 'a']]);
  assert.deepEqual(run('path((.a,.b)[0,1])', { a: [10], b: [20] }), [['a', 0], ['b', 0], ['a', 1], ['b', 1]]);
  assert.deepEqual(run('path(.a | .b)', { a: { b: 1 } }), [['a', 'b']]);
});

test('path(f) over slices, including open ends', () => {
  assert.equal(text('path(.[1:2])', [10, 20, 30]), '[[{"start":1,"end":2}]]');
  assert.equal(text('path(.[1:])', [10, 20, 30]), '[[{"start":1,"end":null}]]');
  assert.equal(text('path(.[:-1])', [10, 20, 30]), '[[{"start":null,"end":-1}]]');
  assert.equal(text('path(.a[1:2])', { a: [10, 20, 30] }), '[["a",{"start":1,"end":2}]]');
  assert.equal(text('path(.[1:2] | .[0])', [10, 20, 30]), '[[{"start":1,"end":2},0]]');
});

test('path(f) through defs and as', () => {
  assert.deepEqual(run('path(def f: .a; f)', { a: 1 }), [['a']]);
  assert.deepEqual(run('path(def f: .a; f | .b)', { a: { b: 1 } }), [['a', 'b']]);
  assert.deepEqual(run('path(def f(g): g; f(.a))', { a: 1 }), [['a']]);
  assert.deepEqual(run('path(def f(g): g | .b; f(.a))', { a: { b: 1 } }), [['a', 'b']]);
  assert.deepEqual(run('path(.a as $x | .b)', { a: 1, b: 2 }), [['b']]);
  assert.deepEqual(run('path(.a | . as $x | $x)', { a: 1 }), [['a']]);
  assert.deepEqual(run('path(.a | . as $x | $x | .b)', { a: { b: 1 } }), [['a', 'b']]);
});

test('path(f): the identity rule and the invalid-path errors', () => {
  fails('path(.a | 1)', { a: 1 }, 'Invalid path expression with result 1');
  fails('path(.a | "x")', { a: 'x' }, 'Invalid path expression with result "x"');
  fails('path(.a | (. + 0))', { a: 1 }, 'Invalid path expression with result 1');
  fails('path(.a | length)', { a: [1, 2] }, 'Invalid path expression with result 2');
  assert.deepEqual(run('path(.a | null)', { a: null }), [['a']]);
  assert.deepEqual(run('path(.a | true)', { a: true }), [['a']]);
  assert.deepEqual(run('path(.a | (1 == 1))', { a: true }), [['a']]);
  assert.deepEqual(run('path(.a | (. , null))', { a: null }), [['a'], ['a']]);
  assert.deepEqual(run('try path(.a | 1) catch .', { a: 1 }), ['Invalid path expression with result 1']);
  fails('path(.a | .b)', { a: 1 }, 'Cannot index number with string ("b")');
  fails('path(1 | .a?)', null, 'Invalid path expression near attempt to access element "a" of 1');
  assert.deepEqual(run('try path(1 | .a?) catch .', null), [
    'Invalid path expression near attempt to access element "a" of 1',
  ]);
});

test('path(f): the optional steps', () => {
  assert.deepEqual(run('path(.a?)', 1), []);
  assert.deepEqual(run('path(.[]?)', 1), []);
  assert.deepEqual(run('path(.a | .b?)', { a: 1 }), []);
  assert.deepEqual(run('path(.a | .[0]?)', { a: [10] }), [['a', 0]]);
  assert.deepEqual(run('path(.[0]?)', 1), []);
  assert.deepEqual(run('path(.[1:2]?)', 1), []);
});

test('paths and paths(f)', () => {
  assert.deepEqual(run('paths', [1, [[], { a: 2 }]]), [[0], [1], [1, 0], [1, 1], [1, 1, 'a']]);
  assert.deepEqual(run('paths', []), []);
  assert.deepEqual(run('paths', {}), []);
  assert.deepEqual(run('paths', 1), []);
  assert.deepEqual(run('paths', [[1]]), [[0], [0, 0]]);
  assert.deepEqual(run('paths(.==2)', [1, 2, 2]), [[1], [2]]);
  assert.deepEqual(run('paths(.>1)', [1, 2, 3]), [[1], [2]]);
  assert.deepEqual(run('paths(type=="string")', ['a', 1, 'b']), [[0], [2]]);
  assert.deepEqual(run('paths(.)', [1, 2]), [[0], [1]]);
  assert.deepEqual(run('paths(empty)', [1, 2]), []);
  assert.deepEqual(run('paths(., .)', [1]), [[0], [0]]);
  assert.deepEqual(run('paths(.==1, .==2)', [1, 2]), [[0], [1]]);
  fails('paths(.a)', { a: { b: 1 } }, 'Cannot index number with string ("a")');
});

test('getpath in value mode and in path mode', () => {
  assert.deepEqual(run('getpath(paths)', [1, 2]), [1, 2]);
  assert.deepEqual(run('path(getpath(paths))', [1, 2]), [[0], [1]]);
  assert.deepEqual(run('path(.a | getpath(paths))', { a: { b: 5 } }), [['a', 'b']]);
  fails('path(getpath("a"))', { a: 1 }, 'Path must be specified as an array');
});

test('getPath(value, path)', () => {
  assert.equal(getPath({ a: { b: 5 } }, ['a', 'b']), 5);
  assert.equal(getPath({ a: { b: 5 } }, ['a', 'x']), null);
  assert.equal(getPath({ a: null }, ['a', 'b']), null);
  assert.throws(() => getPath({ a: 1 }, ['a', 'b']), (e) => e.value === 'Cannot index number with string ("b")');
  assert.equal(getPath(null, ['a']), null);
  assert.deepEqual(getPath({ a: 1 }, []), { a: 1 });
  assert.equal(getPath([10, 20], [5]), null);
  assert.equal(getPath([10, 20], [-1]), 20);
  assert.equal(getPath([10, 20], [1.5]), 20);
  assert.deepEqual(getPath([10, 20, 30], [{ start: 1, end: 2 }]), [20]);
  assert.throws(() => getPath({ a: 1 }, 'a'), (e) => e.value === 'Path must be specified as an array');
  assert.throws(() => getPath({ a: 1 }, [true]), (e) => e.value === 'Cannot index object with boolean (true)');
  assert.throws(() => getPath(1, ['a']), (e) => e.value === 'Cannot index number with string ("a")');
});

test('pathsOf(node, value, env)', () => {
  const paths = (filter, input) => [...pathsOf(compile(filter), input, Env.empty())];
  assert.deepEqual(paths('.a[0,1]', { a: [10, 20] }), [['a', 0], ['a', 1]]);
  assert.deepEqual(paths('.', 42), [[]]);
  assert.throws(() => paths('1', null), (e) => e.value === 'Invalid path expression with result 1');
});
