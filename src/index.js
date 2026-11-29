// The public API (leaf L01-api, DESIGN.md "The public API"). jq(filter, input) returns an iterator of the outputs of
// the jq program `filter` on the JSON value `input`, each output a plain JSON value; the outputs before a runtime
// error are yielded before it throws. A program that does not compile throws a JqCompileError, at the call or at the
// first next(); a runtime error throws a JqError whose `value` is what jq's `try F catch .` would see.

import './modules.js';
import { compile } from './compile.js';
import { Env } from './core/env.js';
import { evaluate } from './core/eval.js';
import { fromJS } from './core/value.js';

export { JqCompileError, JqError } from './core/errors.js';

// jq(filter, input): an iterator of the outputs of `filter` on `input`.
export function jq(filter, input) {
  return evaluate(compile(filter), fromJS(input), Env.empty());
}
