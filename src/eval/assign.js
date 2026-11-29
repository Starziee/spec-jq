// L30-assign: plain assignment `a = b`, one whole new value for each output of b. Its row is in DESIGN.md "Leaves".
//
// jq's `=` (DESIGN.md "Path mode"): the left side is evaluated in path mode and its paths collected whole — a
// path error, or a left side that is no path, raises before the right side runs at all — then for each output of
// the right side, evaluated on the input, every path is set to that output in turn, on one fresh copy of the
// input, and the copy is yielded. A left side with no paths yields the input unchanged for each output of the
// right side (so `1 | .a? = 5` is `1`, and `.a = empty` is nothing at all).
//
// Setting one path is jq's setpath (src/jv_aux.c jv_setpath, jv_set, jv_array_set), repeated here in this file so
// the leaf stays loadable on the stub tree, where L28-setpath-del has not landed and its setPath is a stub; the
// two agree on every case this leaf can reach, and this file never touches setpath.js. A path is an array of
// keys — strings, numbers, and {start, end} slice objects — and each step copies its container, so no value is
// ever changed in place (core/value.js).

import { dumpTrunc } from '../core/dump.js';
import { JqError } from '../core/errors.js';
import { evaluate, evaluatePaths } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { hasKey, isObject, newObject, typeOf } from '../core/value.js';

const INT_MAX = 2147483647;
const INT_MIN = -2147483648;
// jq's array size limit (src/jv.c, the CVE-2024-23337 fix): an array index past (INT_MAX >> 2) is too large, and
// no array grows past that length.
const MAX_ARRAY_INDEX = INT_MAX >> 2;

/** `Cannot index <type> with <type> (<key>)`, jq's shape with the key's dump (DESIGN.md "Errors"). */
function cannotIndex(value, key) {
  return new JqError(`Cannot index ${typeOf(value)} with ${typeOf(key)} (${dumpTrunc(key)})`);
}

/**
 * The path arrays of `node` on `value` in `env`: path mode from the root pair, raising
 * `Invalid path expression with result <value>` for a pair that is no path. (L26-paths' pathsOf, repeated here so
 * this leaf stays loadable on the stub tree; the two agree by DESIGN.md "Path mode".)
 */
function* pathsOf(node, value, env) {
  for (const pv of evaluatePaths(node, { path: [], value }, env)) {
    if (pv.path !== null) {
      yield pv.path;
      continue;
    }
    throw new JqError(`Invalid path expression with result ${dumpTrunc(pv.value)}`);
  }
}

// One bound of a slice over `len`, jq's parse_slice (src/jv_aux.c) as access.js ports it for reading: `raw` is
// the bound's value (undefined when the slice object has no such key), `open` what a null or NaN bound means,
// `low` the least a negative bound may reach. A missing or non-number bound is
// "Array/string slice indices must be integers"; a negative bound counts from the end, clamped to the length.
function sliceBound(len, raw, open, low) {
  if (raw === null || Number.isNaN(raw)) return open;
  if (typeof raw !== 'number') throw new JqError('Array/string slice indices must be integers');
  let at = raw;
  if (at < 0) at += len;
  if (at < 0) at = low;
  if (at > len) at = len;
  return Math.trunc(Math.min(at, INT_MAX));
}

// The [start, end] of a {start, end} slice over `len`: the start as sliceBound reads it, the end the same with
// the length as its open end and the start as its floor — and a fractional end takes the element it cuts into, so
// it rounds up.
function sliceBounds(len, slice) {
  const start = sliceBound(len, hasKey(slice, 'start') ? slice.start : undefined, 0, 0);
  const raw = hasKey(slice, 'end') ? slice.end : undefined;
  if (raw === null || Number.isNaN(raw)) return [start, len];
  if (typeof raw !== 'number') throw new JqError('Array/string slice indices must be integers');
  let to = raw;
  if (to < 0) to += len;
  if (to < 0) to = start;
  if (to > len) to = len;
  const end = Math.min(Math.trunc(Math.min(to, INT_MAX)), len);
  return [start, Math.max(end < len && end < to ? end + 1 : end, start)];
}

// The array position of the number `key` in an array of `len`: truncated toward zero, a negative one counted
// from the end; still negative is "Out of bounds negative array index", NaN is "Cannot set array element at NaN
// index", and past the size limit is "Array index too large".
function arrayIndex(len, key) {
  if (Number.isNaN(key)) throw new JqError('Cannot set array element at NaN index');
  let idx = Math.trunc(Math.min(Math.max(key, INT_MIN), INT_MAX));
  if (idx < 0) idx += len;
  if (idx < 0) throw new JqError('Out of bounds negative array index');
  if (idx > MAX_ARRAY_INDEX) throw new JqError('Array index too large');
  return idx;
}

/** A copy of the jq object `value` (null prototype kept), for copy-on-write. */
function copyObject(value) {
  const out = newObject();
  for (const key of Object.keys(value)) out[key] = value[key];
  return out;
}

// A string key on `value`: a null current becomes an object, a missing key a null.
function setField(value, key, rest, x) {
  if (value === null) {
    const out = newObject();
    out[key] = setPathValue(null, rest, x);
    return out;
  }
  if (!isObject(value)) throw cannotIndex(value, key);
  const out = copyObject(value);
  out[key] = setPathValue(hasKey(value, key) ? value[key] : null, rest, x);
  return out;
}

// A number key on `value`: a null current becomes an array, padded with nulls to the index.
function setElement(value, key, rest, x) {
  if (value !== null && !Array.isArray(value)) throw cannotIndex(value, key);
  const current = value === null ? [] : value;
  const idx = arrayIndex(current.length, key);
  const out = current.slice();
  while (out.length <= idx) out.push(null);
  out[idx] = setPathValue(idx < current.length ? current[idx] : null, rest, x);
  return out;
}

// A slice key on `value`: at the end of the path it splices `x` in (a string is "Cannot update string slices",
// a null an empty array, anything but an array for `x` is "A slice of an array can only be assigned another
// array"); in the middle it recurses into the slice and splices the result back.
function setSlice(value, slice, rest, x) {
  if (typeof value === 'string') {
    const chars = Array.from(value);
    const [start, end] = sliceBounds(chars.length, slice);
    if (rest.length === 0) throw new JqError('Cannot update string slices');
    const inner = chars.slice(start, end).join('');
    const updated = setPathValue(inner, rest, x);
    return chars.slice(0, start).join('') + updated + chars.slice(end).join('');
  }
  if (value !== null && !Array.isArray(value)) {
    throw new JqError('Array/string slice indices must be integers');
  }
  const current = value === null ? [] : value;
  const [start, end] = sliceBounds(current.length, slice);
  if (rest.length === 0) {
    if (!Array.isArray(x)) throw new JqError('A slice of an array can only be assigned another array');
    if (current.length - (end - start) + x.length > MAX_ARRAY_INDEX + 1) {
      throw new JqError('Array index too large');
    }
    return [...current.slice(0, start), ...x, ...current.slice(end)];
  }
  // A slice in the middle of a path: jq reads the slice off the value (a null stays null,
  // it is not an empty array), sets the rest of the path on it, and splices the result back —
  // and splicing back needs an array, so a non-array result is "A slice of an array can only
  // be assigned another array" (so `.[0:2].a = 9` on null fails that way, while `.[0:2].[0] = 9`
  // on null gives [9]). The value read off a null is null, not the empty array above.
  const sliced = value === null ? null : current.slice(start, end);
  const updated2 = setPathValue(sliced, rest, x);
  if (!Array.isArray(updated2)) throw new JqError('A slice of an array can only be assigned another array');
  return [...current.slice(0, start), ...updated2, ...current.slice(end)];
}

// jq's setpath of one path array on one value, copy-on-write: a string key on an object, a number key on an
// array, a slice key spliced, an array key refused on an array — anything else its Cannot-index error.
function setPathValue(value, path, x) {
  if (path.length === 0) return x;
  const [key, ...rest] = path;
  if (typeof key === 'string') return setField(value, key, rest, x);
  if (typeof key === 'number') return setElement(value, key, rest, x);
  if (Array.isArray(key)) {
    if (Array.isArray(value)) throw new JqError('Cannot update field at array index of array');
    throw cannotIndex(value, key);
  }
  return setSlice(value, key, rest, x);
}

function* evaluateAssign(node, input, env) {
  const paths = [...pathsOf(node.left, input, env)];
  for (const value of evaluate(node.right, input, env)) {
    let out = input;
    for (const path of paths) out = setPathValue(out, path, value);
    yield out;
  }
}

defineSyntax('infix', '=', (p, left, token) => ({ kind: 'Assign', left, right: p.parseRight(token) }));
defineNode('Assign', evaluateAssign);
