// L26-paths: path expressions, the builtins path(f), getpath(p), paths and paths(f), and path mode for `.`, `|`,
// `,`, access, slices, iteration, calls, `as` and def. Its row is in DESIGN.md "Leaves"; path mode is DESIGN.md
// "Path mode".
//
// In path mode each output is a pair pv = {path, value}: `path` is an array of keys (numbers, strings, and
// {start, end} objects for slices), or null when the output is no path of the input; `value` is what sits there.
// A node kind with no path evaluator of its own follows jq's identity rule (core/eval.js): each output keeps the
// input's path when it is identical to the input's value, else it becomes a non-path — with jq-1.8.2's
// jv_identical in mind, so a freshly built number or string never keeps a path, only a `$name` of the value or an
// inline null or boolean does. A non-path that reaches an
// index, an iteration or the end of path(f) raises jq's invalid-path-expression errors, each quoted with
// dumpTrunc (core/dump.js), which is jq-1.8.2's jv_dump_string_trunc with its 30-byte buffer; the local jq binary
// is 1.7 and truncates those messages shorter, so it is never the authority here.
//
// The rules this file follows, each checked against jq-1.8.2's behaviour as DESIGN.md states it:
//
//   Identity  the pair passes through unchanged.
//   Pipe      the left's pairs feed the right, in order.
//   Comma     the left's pairs, then the right's, on the same pair.
//   Index     the key runs in value mode on the pair's value, outermost; the target runs in path mode, fastest.
//             A non-path pair raises `Invalid path expression near attempt to access element <key> of <value>`
//             before any index is tried, and an optional step drops only its own Cannot-index error.
//   Slice     as Index, with the bounds outermost (start, then end) and the slice object {start, end} appended
//             as the key; an open end is null. Its value is indexValue of that object, as in value mode.
//   Iterate   a non-path pair raises `Invalid path expression near attempt to iterate through <value>`; an
//             optional step drops only its own Cannot-iterate error. Each entry appends its key.
//   Call      a user def (or a filter parameter, or a jq-source builtin) runs its body in path mode, its `$`
//             arguments bound in value mode on the pair's value, as callDefinition does; a builtin with a
//             `paths` handler runs that; any other builtin follows the identity rule on its value-mode outputs.
//   FuncDef   the rest runs in path mode under the environment with the def bound, as in value mode.
//   Bind      the source runs in VALUE mode on the pair's value (a path error of the source would be the wrong
//             error: `(map(.) | .a) as $x | .b` raises Cannot index, it does not raise an invalid-path error),
//             each of its values bound to the patterns, and the body runs in path mode on the pair itself.
//
// getpath(p) walks the input with indexValue, so a missing key or an out-of-range index gives null, a null
// intermediate gives null, and indexing a value of the wrong type raises its Cannot-index error; a path that is
// not an array raises `Path must be specified as an array`. In path mode getpath appends the whole path it was
// given to the pair's path (a null pair stays null).
//
// paths enumerates every path but the root's, depth-first in jq's `..` order. paths(f) is path(.. | select(f)):
// every subvalue, root first, is tried against f in value mode, and its path is yielded once for each truthy
// output of f, the root's empty path never yielded.

import { JqError } from '../core/errors.js';
import { dumpTrunc } from '../core/dump.js';
import { evaluate, evaluatePaths } from '../core/eval.js';
import { bindPatterns } from '../core/patterns.js';
import { builtinOf, defineBuiltin, definePaths } from '../core/registry.js';
import { identical, isObject, newObject, truthy } from '../core/value.js';
import { indexValue } from './access.js';
import { callDefinition, sourceDefinition } from './call.js';
import { entriesOf } from './iterate.js';

/** `Invalid path expression near attempt to access element <key> of <value>`. */
function invalidAccess(key, value) {
  return new JqError(
    `Invalid path expression near attempt to access element ${dumpTrunc(key)} of ${dumpTrunc(value)}`,
  );
}

/** `Invalid path expression near attempt to iterate through <value>`. */
function invalidIterate(value) {
  return new JqError(`Invalid path expression near attempt to iterate through ${dumpTrunc(value)}`);
}

/** `Invalid path expression with result <value>`, the end of path(f) on a non-path. */
function invalidResult(value) {
  return new JqError(`Invalid path expression with result ${dumpTrunc(value)}`);
}

/** jq's getpath of one path array on one value (DESIGN.md "Shared exports"). */
export function getPath(value, path) {
  if (!Array.isArray(path)) throw new JqError('Path must be specified as an array');
  let current = value;
  for (const key of path) current = indexValue(current, key);
  return current;
}

/**
 * The path arrays `path(node)` yields on `value` in `env` (DESIGN.md "Shared exports"): evaluatePaths of the
 * node from the root pair, raising invalidResult for a pair that is no path.
 */
export function* pathsOf(node, value, env) {
  for (const pv of evaluatePaths(node, { path: [], value }, env)) {
    if (pv.path === null) throw invalidResult(pv.value);
    yield pv.path;
  }
}

// --- the path evaluators ------------------------------------------------------------------------------------------

function* identityPaths(_node, pv) {
  yield pv;
}

function* pipePaths(node, pv, env) {
  for (const first of evaluatePaths(node.left, pv, env)) yield* evaluatePaths(node.right, first, env);
}

function* commaPaths(node, pv, env) {
  yield* evaluatePaths(node.left, pv, env);
  yield* evaluatePaths(node.right, pv, env);
}

// The target's pairs with `key` appended, or the invalid-path error for a non-path pair, or the index's own
// error unless the step is optional: what Index and Slice share, once the key is known.
function* appendKey(node, pv, env, key) {
  for (const target of evaluatePaths(node.target, pv, env)) {
    if (target.path === null) throw invalidAccess(key, target.value);
    let value;
    try {
      value = indexValue(target.value, key);
    } catch (err) {
      if (node.optional && err instanceof JqError) continue;
      throw err;
    }
    yield { path: [...target.path, key], value };
  }
}

function* indexPaths(node, pv, env) {
  for (const key of evaluate(node.key, pv.value, env)) yield* appendKey(node, pv, env, key);
}

function* slicePaths(node, pv, env) {
  const froms = node.from === null ? [null] : evaluate(node.from, pv.value, env);
  for (const from of froms) {
    const tos = node.to === null ? [null] : evaluate(node.to, pv.value, env);
    for (const to of tos) {
      const key = newObject();
      key.start = from;
      key.end = to;
      yield* appendKey(node, pv, env, key);
    }
  }
}

function* iteratePaths(node, pv, env) {
  for (const target of evaluatePaths(node.target, pv, env)) {
    if (target.path === null) throw invalidIterate(target.value);
    let entries;
    try {
      entries = entriesOf(target.value);
    } catch (err) {
      if (node.optional && err instanceof JqError) continue;
      throw err;
    }
    for (const [key, value] of entries) yield { path: [...target.path, key], value };
  }
}

function* callPaths(node, pv, env) {
  const definition = env.getFunc(node.name, node.args.length);
  if (definition !== undefined) {
    yield* callDefinition(definition, node.args, pv.value, env, (bound) =>
      evaluatePaths(definition.body, pv, bound),
    );
    return;
  }
  const builtin = builtinOf(node.name, node.args.length);
  if (builtin !== undefined && builtin.paths !== undefined) {
    yield* builtin.paths(pv, node.args.map((arg) => ({ node: arg, env })), env);
    return;
  }
  if (builtin !== undefined && builtin.fn === undefined && builtin.gen === undefined) {
    const source = sourceDefinition(builtin);
    yield* callDefinition(source, node.args, pv.value, env, (bound) =>
      evaluatePaths(source.body, pv, bound),
    );
    return;
  }
  for (const value of evaluate(node, pv.value, env)) {
    yield { path: identical(value, pv.value) ? pv.path : null, value };
  }
}

function* funcDefPaths(node, pv, env) {
  const definition = { params: node.params, body: node.body, env: null };
  const nextEnv = env.withFunc(node.name, node.params.length, definition);
  definition.env = nextEnv;
  yield* evaluatePaths(node.rest, pv, nextEnv);
}

function* bindPaths(node, pv, env) {
  for (const value of evaluate(node.source, pv.value, env)) {
    yield* bindPatterns(node.patterns, value, env, (bound) => evaluatePaths(node.body, pv, bound));
  }
}

definePaths('Identity', identityPaths);
definePaths('Pipe', pipePaths);
definePaths('Comma', commaPaths);
definePaths('Index', indexPaths);
definePaths('Slice', slicePaths);
definePaths('Iterate', iteratePaths);
definePaths('Call', callPaths);
definePaths('FuncDef', funcDefPaths);
definePaths('Bind', bindPaths);

// --- the builtins ---------------------------------------------------------------------------------------------------

function* pathGen(input, args, _env) {
  yield* pathsOf(args[0].node, input, args[0].env);
}

function* getpathGen(input, args, _env) {
  for (const path of evaluate(args[0].node, input, args[0].env)) yield getPath(input, path);
}

function* getpathPaths(pv, args, _env) {
  for (const path of evaluate(args[0].node, pv.value, args[0].env)) {
    const value = getPath(pv.value, path);
    yield { path: pv.path === null ? null : [...pv.path, ...path], value };
  }
}

/** Every [value, path] of the tree under `value`, root first, depth-first in `..` order. */
function* enumerate(value, prefix) {
  yield [value, prefix];
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      yield* enumerate(value[index], [...prefix, index]);
    }
    return;
  }
  if (isObject(value)) {
    for (const key of Object.keys(value)) yield* enumerate(value[key], [...prefix, key]);
  }
}

function* pathsGen(input) {
  for (const [, path] of enumerate(input, [])) {
    if (path.length > 0) yield path;
  }
}

function* pathsFilterGen(input, args, _env) {
  for (const [value, path] of enumerate(input, [])) {
    for (const output of evaluate(args[0].node, value, args[0].env)) {
      if (truthy(output) && path.length > 0) yield path;
    }
  }
}

defineBuiltin({ name: 'path', arity: 1, gen: pathGen });
defineBuiltin({ name: 'getpath', arity: 1, gen: getpathGen, paths: getpathPaths });
defineBuiltin({ name: 'paths', arity: 0, gen: pathsGen });
defineBuiltin({ name: 'paths', arity: 1, gen: pathsFilterGen });
