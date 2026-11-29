// L03-parser: the parser core, the Pratt loop over core/syntax.js's binding powers, statements, postfix suffixes,
// Binary nodes and the compile-time scope; every construct's own parse function comes from the registry. Its row is
// in DESIGN.md "Leaves", the parser object `p` it hands each parse function in DESIGN.md "The parser".

import { JqCompileError } from '../core/errors.js';
import { syntaxOf } from '../core/registry.js';
import { BINDING_POWER, BINARY_OPERATORS, POSTFIX_POWER, STATEMENT_POWER, tokenKey } from '../core/syntax.js';

const LEAF = 'L03-parser';

class Parser {
  constructor(tokens, scope) {
    this.tokens = tokens;
    this.pos = 0;
    this.scope = scope;
  }

  fail(message) {
    const token = this.peek();
    throw new JqCompileError(`${LEAF}: ${message} at line ${token.line}`);
  }

  peek(n = 0) {
    const index = Math.min(this.pos + n, this.tokens.length - 1);
    return this.tokens[index];
  }

  next() {
    const token = this.tokens[this.pos];
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return token;
  }

  at(key) {
    return tokenKey(this.peek()) === key;
  }

  accept(key) {
    return this.at(key) ? this.next() : null;
  }

  expect(key) {
    if (!this.at(key)) this.fail(`expected ${key}`);
    return this.next();
  }

  // Runs `fn` with `env` as the compile-time scope, and restores the old one afterwards.
  withScope(env, fn) {
    const before = this.scope;
    this.scope = env;
    try {
      return fn();
    } finally {
      this.scope = before;
    }
  }

  // A whole query (statements, `|`, `,`) up to a closing token.
  parseQuery() {
    return this.parseExpr(0);
  }

  // One term with its suffixes: the operand of `try`, `catch` and unary `-`.
  parsePostfix() {
    return this.parseExpr(POSTFIX_POWER);
  }

  // The right operand of the infix `token`, by its power and associativity.
  parseRight(token) {
    const power = BINDING_POWER[tokenKey(token)];
    return this.parseExpr(power.assoc === 'right' ? power.bp - 1 : power.bp);
  }

  // A whole query from another token list (an interpolation's), in the current scope.
  parseTokens(tokens) {
    const sub = new Parser(tokens, this.scope);
    const node = sub.parseQuery();
    if (!sub.at('eof')) sub.fail('tokens left over');
    return node;
  }

  // A term: a statement that reads the whole query after it, or a prefix and its suffixes.
  parseTerm() {
    const token = this.next();
    const parse = syntaxOf('prefix', tokenKey(token));
    if (parse === undefined) this.fail('a term cannot start here');
    return this.parseSuffixes(parse(this, token));
  }

  callPostfix(key, left, token) {
    const parse = syntaxOf('postfix', key);
    if (parse === undefined) this.fail(`no suffix ${key}`);
    return parse(this, left, token);
  }

  // The suffix loop: field tokens, `[` (index or slice), `[]`, the dotstring of `.` before a string, and `?`.
  // A `.` before a `[` is skipped, so `.a.[0]` reads as `.a[0]`.
  parseSuffixes(left) {
    let node = left;
    for (;;) {
      if (this.at('field')) {
        node = this.callPostfix('field', node, this.next());
      } else if (this.at('.') && this.peek(1).type === 'string') {
        this.next();
        node = this.callPostfix('dotstring', node, this.next());
      } else if (this.at('.') && tokenKey(this.peek(1)) === '[') {
        this.next();
      } else if (this.at('[')) {
        const open = this.next();
        if (this.at(']')) {
          this.next();
          node = this.callPostfix('[]', node, open);
        } else {
          node = this.callPostfix('[', node, open);
        }
      } else if (this.at('?')) {
        node = this.callPostfix('?', node, this.next());
      } else {
        return node;
      }
    }
  }

  parseExpr(minBp) {
    const first = this.peek();
    if (minBp <= STATEMENT_POWER) {
      const statement = syntaxOf('statement', tokenKey(first));
      if (statement !== undefined) {
        this.next();
        return statement(this, first);
      }
    }
    let left = this.parseTerm();
    for (;;) {
      const token = this.peek();
      const power = BINDING_POWER[tokenKey(token)];
      if (power === undefined || power.bp <= minBp) return left;
      this.next();
      if (BINARY_OPERATORS.has(tokenKey(token))) {
        left = { kind: 'Binary', op: tokenKey(token), left, right: this.parseRight(token) };
      } else {
        const infix = syntaxOf('infix', tokenKey(token));
        if (infix === undefined) this.fail(`no infix ${tokenKey(token)}`);
        left = infix(this, left, token);
      }
      if (power.assoc === 'none') {
        const next = BINDING_POWER[tokenKey(this.peek())];
        if (next !== undefined && next.bp === power.bp) this.fail('operators of this power do not chain');
      }
    }
  }
}

// parseProgram(tokens, scope): the AST of a whole program; `scope`, an Env, names what is already defined (a
// jq-coded builtin's parameters). An empty program is a compile error, as in jq. A program jq refuses is a
// JqCompileError.
export function parseProgram(tokens, scope) {
  const parser = new Parser(tokens, scope);
  if (parser.at('eof')) parser.fail('an empty program');
  const node = parser.parseQuery();
  if (!parser.at('eof')) parser.fail('tokens left over');
  return node;
}
