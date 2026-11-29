// compile(filter) (leaf L01-api, DESIGN.md "The pipeline"): the AST of the program text, by tokenize (src/lexer) and
// parseProgram (src/parser) under an empty compile-time scope (core/env.js); a program jq refuses is a thrown
// JqCompileError.

import { Env } from './core/env.js';
import { tokenize } from './lexer/lexer.js';
import { parseProgram } from './parser/parser.js';

// compile(filter): the AST of the jq program `filter`.
export function compile(filter) {
  return parseProgram(tokenize(filter), Env.empty());
}
