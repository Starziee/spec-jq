// L28-setpath-del: del(f) and pick(f) through jq(). These need L26-paths (pathsOf, getPath), so they run on a
// tree with that leaf layered in, not on the clean tree: on the clean tree every one of them fails with
// "spec-jq: not implemented: L26-paths". The setpath/delpaths cases live in test/L28-setpath-del.test.js.
// Object results are compared as JSON text: this tree's objects carry a null prototype.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jq } from '../src/index.js';

const run = (filter, input) => [...jq(filter, input)];
const text = (filter, input) => JSON.stringify(run(filter, input));

test('del(f) deletes every path of f, longest down', () => {
  assert.deepEqual(run('del(.[2:4],.[0],.[-2:])', [0, 1, 2, 3, 4, 5, 6, 7]), [[1, 4, 5]]);
  assert.deepEqual(run('del(.[1], .[-6], .[2], .[-3:9])', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
    [[0, 3, 5, 6, 9]]);
  assert.equal(
    text('del(.), del(empty), del((.foo,.bar,.baz) | .[2,3,0]), del(.foo[0], .bar[0], .foo, .baz.bar[0].x)',
      { foo: [0, 1, 2, 3, 4], bar: [0, 1] }),
    '[null,{"foo":[0,1,2,3,4],"bar":[0,1]},{"foo":[1,4],"bar":[1]},{"bar":[1]}]',
  );
  assert.equal(text('del(.a, .b)', { a: 1, b: 2, c: 3 }), '[{"c":3}]');
  assert.equal(text('del(.a.b)', { a: { b: 1, c: 2 } }), '[{"a":{"c":2}}]');
  assert.equal(text('del(.missing)', { a: 1 }), '[{"a":1}]');
});

test('pick(f) keeps only the paths of f', () => {
  assert.equal(text('pick(.a.b.c)', null), '[{"a":{"b":{"c":null}}}]');
  assert.equal(text('pick(.a, .b)', { a: 1, b: 2, c: 3 }), '[{"a":1,"b":2}]');
  assert.equal(text('pick(.a.b)', { a: { b: 1, c: 2 }, d: 3 }), '[{"a":{"b":1}}]');
  assert.equal(text('pick(.missing)', { a: 1 }), '[{"missing":null}]');
  assert.deepEqual(run('pick(.[0], .[2])', [10, 20, 30, 40]), [[10, null, 30]]);
});
