// L28-setpath-del: the builtins setpath(p; v), delpaths(ps), del(f) and pick(f). Its row is in DESIGN.md "Leaves".
// The value rules are jq-1.8.2's jv_setpath, jv_delpaths, jv_set and jv_dels (src/jv_aux.c), ported from jq (MIT
// licence), with jv_get from L06-access (indexValue), jq's total order from L11-compare (compare, equals), and the
// path evaluation of del(f) and pick(f) from L26-paths (pathsOf, getPath). A path is an array of keys: strings and
// numbers, and {start, end} objects for slices. A value is never mutated: every step builds a new container.
//
//   setpath    jv_setpath: an empty path returns the value; a slice head replaces the slice of the value it gets;
//              any other head reads the child with jv_get, makes the slot with jv_set of null, then sets the
//              recursively set child back. A path that is no array raises "Path must be specified as an array";
//              one longer than 10000, "Path too deep".
//   jv_set     a string key on an object or null (null becomes an object), a number key on an array or null
//              (null becomes an array, a negative index counts from the end, out of range extends with nulls,
//              NaN raises "Cannot set array element at NaN index"), a slice key on an array or null (null
//              becomes an array; the value must be an array, spliced in), a slice key on a string raises
//              "Cannot update string slices", anything else "Cannot update field at <key kind> index of <type>".
//   delpaths   jv_delpaths: the paths are sorted in jq's order, each checked to be an array ("Path must be
//              specified as array, not <kind>") and no deeper than 10000; none deletes nothing, an empty path
//              deletes everything (null); the rest go through delpaths_sorted, longest down: at each level the
//              keys a path ends on are gathered and deleted together by jv_dels, and the deeper ones recurse
//              first, a missing (null) intermediate skipped.
//   del(f)     delpaths([path(f)]): every path of f, collected before anything is deleted.
//   pick(f)    the input's value at each path of f, set into null in f's order (jq's builtin.jq definition).

import { JqError } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { hasKey, isObject, newObject, typeOf } from '../core/value.js';
import { indexValue } from './access.js';
import { compare, equals } from './compare.js';
import { getPath, pathsOf } from './paths.js';

const MAX_PATH_DEPTH = 10000;
const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

/** A new object with `t`'s entries: values are never mutated. */
function copyObject(t) {
  return Object.assign(newObject(), t);
}

// One bound of a slice object: `missing` when the key is absent or null, else the number, or jq's error.
function boundOf(slice, key, missing) {
  const value = hasKey(slice, key) ? slice[key] : null;
  if (value === null) return missing;
  if (typeof value !== 'number') throw new JqError('Array/string slice indices must be integers');
  return value;
}

// parse_slice of jq (src/jv_aux.c): the [start, end] a slice object cuts over a length of `len`.
function sliceSpan(len, slice) {
  const rawStart = boundOf(slice, 'start', 0);
  const rawEnd = boundOf(slice, 'end', len);
  let start = Number.isNaN(rawStart) ? 0 : rawStart;
  if (start < 0) start += len;
  if (start < 0) start = 0;
  if (start > len) start = len;
  start = Math.trunc(start);
  let end = Number.isNaN(rawEnd) ? len : rawEnd;
  if (end < 0) end += len;
  if (end < 0) end = start;
  const whole = end;
  end = Math.trunc(Math.min(end, INT_MAX));
  if (end > len) end = len;
  if (end < len && end < whole) end += 1;
  return [start, Math.max(end, start)];
}

// jv_array_set (src/jv.c): the index counted from the end when negative, the array extended with nulls.
function arraySet(array, index, value) {
  let idx = Math.trunc(Math.min(Math.max(index, INT_MIN), INT_MAX));
  if (idx < 0) idx += array.length;
  if (idx < 0) throw new JqError('Out of bounds negative array index');
  if (idx > (INT_MAX >> 2)) throw new JqError('Array index too large');
  const out = [...array];
  while (out.length < idx) out.push(null);
  out[idx] = value;
  return out;
}

// jv_set of jq (src/jv_aux.c): `t` with key `k` set to `v`, a new value; jq's errors as JqError.
function jvSet(t, k, v) {
  if (typeof k === 'string' && (isObject(t) || t === null)) {
    const out = copyObject(t === null ? newObject() : t);
    out[k] = v;
    return out;
  }
  if (typeof k === 'number' && (Array.isArray(t) || t === null)) {
    if (Number.isNaN(k)) throw new JqError('Cannot set array element at NaN index');
    return arraySet(t === null ? [] : t, k, v);
  }
  if (isObject(k) && (Array.isArray(t) || t === null)) {
    const array = t === null ? [] : t;
    const [start, end] = sliceSpan(array.length, k);
    if (!Array.isArray(v)) throw new JqError('A slice of an array can only be assigned another array');
    return [...array.slice(0, start), ...v, ...array.slice(end)];
  }
  if (isObject(k) && typeof t === 'string') throw new JqError('Cannot update string slices');
  throw new JqError(`Cannot update field at ${typeOf(k)} index of ${typeOf(t)}`);
}

/**
 * jq's setpath of one path array on one value (DESIGN.md "Shared exports"). The walk down is iterative: each step
 * reads the child with jv_get and makes the slot with jv_set of null (a slice head takes no slot, it replaces
 * the slice of the value it gets), and the walk back up sets each result into its slot.
 */
export function setPath(value, path, x) {
  if (!Array.isArray(path)) throw new JqError('Path must be specified as an array');
  if (path.length > MAX_PATH_DEPTH) throw new JqError('Path too deep');
  const frames = [];
  let current = value;
  for (const key of path) {
    const child = indexValue(current, key);
    frames.push([isObject(key) ? current : jvSet(current, key, null), key]);
    current = child;
  }
  let out = x;
  for (let i = frames.length - 1; i >= 0; i -= 1) out = jvSet(frames[i][0], frames[i][1], out);
  return out;
}

// jv_dels of jq on an array (src/jv_aux.c): the indices and slice spans dropped, in one pass.
function delsArray(t, keys) {
  const drop = new Set();
  const spans = [];
  for (const key of keys) {
    if (typeof key === 'number') {
      if (Number.isNaN(key) || key < INT_MIN || key > INT_MAX) continue;
      const idx = Math.trunc(key);
      drop.add(idx < 0 ? t.length + idx : idx);
    } else if (isObject(key)) {
      spans.push(sliceSpan(t.length, key));
    } else {
      throw new JqError(`Cannot delete ${typeOf(key)} element of array`);
    }
  }
  return t.filter((_, i) => !drop.has(i) && !spans.some(([start, end]) => start <= i && i < end));
}

// jv_dels of jq (src/jv_aux.c): `t` with every key of `keys` (sorted) deleted, a new value.
function jvDels(t, keys) {
  if (t === null || keys.length === 0) return t;
  if (Array.isArray(t)) return delsArray(t, keys);
  if (isObject(t)) {
    const out = copyObject(t);
    for (const key of keys) {
      if (typeof key !== 'string') throw new JqError(`Cannot delete ${typeOf(key)} field of object`);
      delete out[key];
    }
    return out;
  }
  throw new JqError(`Cannot delete fields from ${typeOf(t)}`);
}

// delpaths_sorted of jq (src/jv_aux.c): the paths share their prefix at `start`; the keys a path ends on are
// gathered and deleted together, the deeper ones recursed into first, a null intermediate skipped.
function delSorted(object, paths, start) {
  const delKeys = [];
  let i = 0;
  while (i < paths.length) {
    const key = paths[i][start];
    let j = i + 1;
    while (j < paths.length && equals(paths[j][start], key)) j += 1;
    if (paths[i].length === start + 1) {
      delKeys.push(key);
    } else {
      const sub = indexValue(object, key);
      if (sub !== null) object = jvSet(object, key, delSorted(sub, paths.slice(i, j), start + 1));
    }
    i = j;
  }
  return jvDels(object, delKeys);
}

/** jq's delpaths, every path deleted from the longest down (DESIGN.md "Shared exports"). */
export function deletePaths(value, paths) {
  if (!Array.isArray(paths)) throw new JqError('Paths must be specified as an array');
  const sorted = [...paths].sort(compare);
  for (const path of sorted) {
    if (!Array.isArray(path)) throw new JqError(`Path must be specified as array, not ${typeOf(path)}`);
    if (path.length > MAX_PATH_DEPTH) throw new JqError('Path too deep');
  }
  if (sorted.length === 0) return value;
  if (sorted[0].length === 0) return null;
  return delSorted(value, sorted, 0);
}

// --- the builtins ---------------------------------------------------------------------------------------------------

defineBuiltin({ name: 'setpath', arity: 2, fn: (input, path, value) => setPath(input, path, value) });
defineBuiltin({ name: 'delpaths', arity: 1, fn: (input, paths) => deletePaths(input, paths) });

function* delGen(input, args, _env) {
  const paths = [...pathsOf(args[0].node, input, args[0].env)];
  yield deletePaths(input, paths);
}

function* pickGen(input, args, _env) {
  let out = null;
  for (const path of pathsOf(args[0].node, input, args[0].env)) {
    out = setPath(out, path, getPath(input, path));
  }
  yield out;
}

defineBuiltin({ name: 'del', arity: 1, gen: delGen });
defineBuiltin({ name: 'pick', arity: 1, gen: pickGen });
