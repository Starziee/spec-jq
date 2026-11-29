// L54-split-join: split(s) on a plain string separator and join(s) (DESIGN.md "Leaves").
//
// split is jq's plain-string split: an empty input splits to [], an empty separator splits into code points,
// anything but two strings raises `split input and separator must be strings`. join walks the input's values
// (arrays and objects, as `.[]` does) and adds them with the separator between them, where a null element adds
// as "", a number or boolean adds as its text, a string adds as itself, and an array or object element adds as
// itself, so jq's `+` raises its own `cannot be added` message for it. The separator is never touched when the
// input has fewer than two values, so `["a"] | join(1)` is `"a"` and `[] | join(1)` is `""`.

import { dump } from '../core/dump.js';
import { JqError } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { add } from '../eval/additive.js';
import { entriesOf } from '../eval/iterate.js';

function split(input, separator) {
  if (typeof input !== 'string' || typeof separator !== 'string') {
    throw new JqError('split input and separator must be strings');
  }
  if (input === '') return [];
  if (separator === '') return Array.from(input);
  return input.split(separator);
}

/** What one element of join's input adds as: null as "", a scalar as its text, a container as itself. */
function piece(value) {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return dump(value);
  return value;
}

function join(input, separator) {
  let out = '';
  let first = true;
  for (const [, value] of entriesOf(input)) {
    const part = piece(value);
    out = first ? add(out, part) : add(add(out, separator), part);
    first = false;
  }
  return out;
}

defineBuiltin({ name: 'split', arity: 1, fn: split });
defineBuiltin({ name: 'join', arity: 1, fn: join });
