// L24-destructure: array and object patterns after `as`, in reduce and in foreach (DESIGN.md "Patterns" and
// "Leaves"). A pattern is `$name` (read by L05-vars), or `[p, ...]` / `{key: p, ...}` read here. The shapes are
// fixed by DESIGN.md: ArrayPattern {elements}, ObjectPattern {entries: [{key, bind, pattern}]} where `key` is a
// node evaluated with the destructured value as `.`, `bind` is the `$name` of the `{$name}` and `{$name: p}`
// forms (or null), and `pattern` is the sub-pattern (or null).
//
// Matching is jq-1.8.2's: an array element is the value at that index, an object entry is the value at its key,
// both through L06-access's indexValue (so a missing element or key binds null, indexing null gives null, and a
// value of the wrong type raises). jq's destructuring reports a failed index as `Cannot index <type> with
// <type>`, with the key's value quoted only for a string key (verified against jq 1.7; the public examples and
// DESIGN.md are the authority for 1.8.2, and jq.test holds no error case for a failing destructure).

import { JqError } from '../core/errors.js';
import { dumpTrunc } from '../core/dump.js';
import { Env } from '../core/env.js';
import { evaluate } from '../core/eval.js';
import { destructure } from '../core/patterns.js';
import { definePattern, defineSyntax, operatorOf } from '../core/registry.js';
import { newObject, typeOf } from '../core/value.js';
import { indexValue } from './access.js';
import { parseTemplate } from './basics.js';
import { parsePattern } from './variables.js';

// --- matching -------------------------------------------------------------------------------------------------------

// The value at `key` of `value`, with jq's destructuring error (not L06-access's `.[e]` error) on a failure.
function patternIndex(value, key) {
  try {
    return indexValue(value, key);
  } catch (err) {
    if (err instanceof JqError && typeof err.value === 'string' && err.value.startsWith('Cannot index ')) {
      const shown = typeof key === 'string' ? ` (${dumpTrunc(key)})` : '';
      throw new JqError(`Cannot index ${typeOf(value)} with ${typeOf(key)}${shown}`);
    }
    throw err;
  }
}

// Every Env that binding `pattern` to `value` gives, in jq's order. A `$name` is bound by core's destructure.
function matchOne(pattern, value, env) {
  return destructure(pattern, value, env);
}

// The matcher of an ArrayPattern: element i is the value at index i, matched left to right.
function matchArray(pattern, value, env) {
  let envs = [env];
  pattern.elements.forEach((element, i) => {
    const at = patternIndex(value, i);
    const next = [];
    for (const bound of envs) next.push(...matchOne(element, at, bound));
    envs = next;
  });
  return envs;
}

// The keys an object pattern's `key` node gives for `value` (evaluated with `value` as `.`).
function* keyValues(key, value, env) {
  yield* evaluate(key, value, env);
}

// The matcher of an ObjectPattern: each entry binds its `$name` (if any) to the value at its key and matches its
// sub-pattern (if any) against that same value; a key with several outputs binds once per output.
function matchObject(pattern, value, env) {
  let envs = [env];
  for (const entry of pattern.entries) {
    const next = [];
    for (const bound of envs) {
      for (const key of keyValues(entry.key, value, bound)) {
        const at = patternIndex(value, key);
        let sub = [bound];
        if (entry.bind !== null) sub = sub.map((e) => e.withVar(entry.bind, at));
        if (entry.pattern !== null) {
          const matched = [];
          for (const e of sub) matched.push(...matchOne(entry.pattern, at, e));
          sub = matched;
        }
        next.push(...sub);
      }
    }
    envs = next;
  }
  return envs;
}

// --- parsing --------------------------------------------------------------------------------------------------------

// A constant node and its value, or {constant: false}: DESIGN.md "The parser" folds a constant `(query)` key
// while parsing, and a constant that is not a string is a compile error. A node is a constant when it is a
// Literal, a Template with no interpolation, a constant piped through `.`, a Binary of constants whose operator
// does not raise on them, `[]`, an array of constants joined by a left-nested `,`, or an object whose every key
// and value is a constant and every key a string. Unary minus is never folded. Exported for the collections
// leaf, whose object keys are folded by the same rule.
function templateConstant(node) {
  return node.parts.every((part) => typeof part === 'string')
    ? { constant: true, value: node.parts.join('') }
    : { constant: false };
}

function pipeConstant(node) {
  if (node.left.kind === 'Identity') return constantOf(node.right);
  if (node.right.kind === 'Identity') return constantOf(node.left);
  const left = constantOf(node.left);
  if (!left.constant) return { constant: false };
  try {
    const outs = [...evaluate(node.right, left.value, Env.empty())];
    return outs.length === 1 ? { constant: true, value: outs[0] } : { constant: false };
  } catch {
    return { constant: false };
  }
}

function binaryConstant(node) {
  const left = constantOf(node.left);
  if (!left.constant) return { constant: false };
  const right = constantOf(node.right);
  if (!right.constant) return { constant: false };
  const op = operatorOf(node.op);
  if (op === undefined) return { constant: false };
  try {
    return { constant: true, value: op(left.value, right.value) };
  } catch {
    return { constant: false };
  }
}

function arrayConstant(node) {
  if (node.body === null) return { constant: true, value: [] };
  const values = commaValues(node.body);
  return values === null ? { constant: false } : { constant: true, value: values };
}

function objectConstant(node) {
  const obj = newObject();
  for (const entry of node.entries) {
    const key = constantOf(entry.key);
    if (!key.constant || typeof key.value !== 'string') return { constant: false };
    const val = constantOf(entry.value);
    if (!val.constant) return { constant: false };
    obj[key.value] = val.value;
  }
  return { constant: true, value: obj };
}

export function constantOf(node) {
  switch (node.kind) {
    case 'Literal':
      return { constant: true, value: node.value };
    case 'Template':
      return templateConstant(node);
    case 'Pipe':
      return pipeConstant(node);
    case 'Binary':
      return binaryConstant(node);
    case 'ArrayCons':
      return arrayConstant(node);
    case 'ObjectCons':
      return objectConstant(node);
    default:
      return { constant: false };
  }
}

// The values of a left-nested `,` tree of constants, or null when it is not one: `[1, 2, 3]` folds, `[1, (2, 3)]`
// does not (its right side is itself a `,`).
function commaValues(node) {
  if (node.kind === 'Comma') {
    const left = commaValues(node.left);
    if (left === null) return null;
    const right = constantOf(node.right);
    return right.constant ? [...left, right.value] : null;
  }
  const one = constantOf(node);
  return one.constant ? [one.value] : null;
}

// A `(query)` key that is a constant but not a string does not compile (DESIGN.md "The parser").
function checkConstantKey(p, key) {
  const found = constantOf(key);
  if (found.constant && typeof found.value !== 'string') {
    p.fail(`Cannot use ${typeOf(found.value)} (${dumpTrunc(found.value)}) as object key`);
  }
}

// One entry of an object pattern, after its first token is consumed: `{$name}`, `{$name: p}`, `name: p`,
// `"str": p`, or `(query): p`. A bare name or string without `:` is a compile error, as in jq.
function parseObjectEntry(p) {
  const token = p.next();
  if (token.type === 'binding') {
    const name = token.value;
    if (p.accept(':')) {
      return { key: { kind: 'Literal', value: name }, bind: name, pattern: parsePattern(p) };
    }
    return { key: { kind: 'Literal', value: name }, bind: name, pattern: null };
  }
  let key;
  if (token.type === 'ident' || token.type === 'keyword') {
    key = { kind: 'Literal', value: token.value };
  } else if (token.type === 'string') {
    key = parseTemplate(p, token, (node) => node);
  } else if (token.type === 'punct' && token.value === '(') {
    key = p.parseQuery();
    p.expect(')');
    checkConstantKey(p, key);
  } else {
    p.fail('syntax error: an object pattern entry is $name, name: pattern, "str": pattern or (query): pattern');
  }
  p.expect(':');
  return { key, bind: null, pattern: parsePattern(p) };
}

// `[` (consumed): `[p, ...]`. An empty pattern is a compile error, as in jq.
function parseArrayPattern(p) {
  if (p.at(']')) p.fail('syntax error: an array pattern needs at least one pattern');
  const elements = [parsePattern(p)];
  while (p.accept(',')) elements.push(parsePattern(p));
  p.expect(']');
  return { kind: 'ArrayPattern', elements };
}

// `{` (consumed): `{entry, ...}`. An empty pattern is a compile error, as in jq.
function parseObjectPattern(p) {
  if (p.at('}')) p.fail('syntax error: an object pattern needs at least one entry');
  const entries = [parseObjectEntry(p)];
  while (p.accept(',')) entries.push(parseObjectEntry(p));
  p.expect('}');
  return { kind: 'ObjectPattern', entries };
}

defineSyntax('pattern', '[', parseArrayPattern);
defineSyntax('pattern', '{', parseObjectPattern);
definePattern('ArrayPattern', matchArray);
definePattern('ObjectPattern', matchObject);
