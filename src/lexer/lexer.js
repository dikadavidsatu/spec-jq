// L02-lexer: every token of the language, string escapes and interpolation, comments. Its row is in DESIGN.md
// "Leaves"; the token shapes are core/syntax.js's. tokenize(text) reads the whole program text into tokens that
// end with one `eof` token; a text jq cannot lex (a bad character, a bad escape, an unterminated string or
// interpolation) is a JqCompileError, whose message is never compared.

import { JqCompileError } from '../core/errors.js';
import { KEYWORDS, PUNCTUATION } from '../core/syntax.js';

const LEAF = 'L02-lexer';

const NUMBER_AT = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/;
const HEX4 = /^[0-9a-fA-F]{4}$/;

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isNameStart(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isNameChar(ch) {
  return isNameStart(ch) || isDigit(ch);
}

class Lexer {
  constructor(text) {
    this.text = text;
    this.pos = 0;
    this.line = 1;
  }

  fail(message) {
    throw new JqCompileError(`${LEAF}: ${message} at line ${this.line}`);
  }

  atEnd() {
    return this.pos >= this.text.length;
  }

  // Whitespace (space, tab, CR, LF) and comments. A comment runs from `#` to the end of the line; a backslash
  // just before the newline continues it onto the next line, and a doubled backslash is a pair, so a newline
  // after the pair ends the comment after all.
  skipSpace() {
    for (;;) {
      const ch = this.text[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        this.pos += 1;
      } else if (ch === '\n') {
        this.pos += 1;
        this.line += 1;
      } else if (ch === '#') {
        this.skipComment();
      } else {
        return;
      }
    }
  }

  skipComment() {
    this.pos += 1;
    while (!this.atEnd() && this.text[this.pos] !== '\n') {
      if (this.text[this.pos] === '\\' && this.text[this.pos + 1] === '\n') {
        this.pos += 2;
        this.line += 1;
      } else if (this.text[this.pos] === '\\' && this.text[this.pos + 1] === '\\') {
        this.pos += 2;
      } else {
        this.pos += 1;
      }
    }
  }

  // One name segment, [a-zA-Z_][a-zA-Z_0-9]*; the caller has seen the first character.
  readName() {
    const from = this.pos;
    while (!this.atEnd() && isNameChar(this.text[this.pos])) this.pos += 1;
    return this.text.slice(from, this.pos);
  }

  // An identifier, with `::` segments kept whole; a plain name that spells a keyword is a keyword token.
  readIdent(start, line) {
    let name = this.readName();
    while (this.text.startsWith('::', this.pos) && isNameStart(this.text[this.pos + 2] ?? '')) {
      this.pos += 2;
      name += `::${this.readName()}`;
    }
    if (!name.includes('::') && KEYWORDS.has(name)) return { type: 'keyword', value: name, start, line };
    return { type: 'ident', value: name, start, line };
  }

  readNumber(start, line) {
    const match = NUMBER_AT.exec(this.text.slice(this.pos));
    if (match === null) this.fail('a number that does not read');
    const text = match[0];
    this.pos += text.length;
    return { type: 'number', value: Number(text), text, start, line };
  }

  // The four hex digits of a \u escape; the `\u` is already consumed.
  readHex4() {
    const hex = this.text.slice(this.pos, this.pos + 4);
    if (!HEX4.test(hex)) this.fail('a \\u escape without four hex digits');
    this.pos += 4;
    return Number.parseInt(hex, 16);
  }

  // One escape's text, the backslash already consumed and `ch` the character after it. A high surrogate escape
  // must be followed at once by a low surrogate escape, and the pair is joined; a high one alone is a compile
  // error, and a lone low one becomes U+FFFD.
  readEscape(ch) {
    switch (ch) {
      case '"': return '"';
      case '\\': return '\\';
      case '/': return '/';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case 'u': {
        const first = this.readHex4();
        if (first >= 0xd800 && first <= 0xdbff) {
          if (this.text[this.pos] !== '\\' || this.text[this.pos + 1] !== 'u') {
            this.fail('a high surrogate escape not followed by a low one');
          }
          this.pos += 2;
          const second = this.readHex4();
          if (second < 0xdc00 || second > 0xdfff) this.fail('a high surrogate escape not followed by a low one');
          return String.fromCodePoint(0x10000 + (first - 0xd800) * 0x400 + (second - 0xdc00));
        }
        if (first >= 0xdc00 && first <= 0xdfff) return '\ufffd';
        return String.fromCharCode(first);
      }
      default:
        return this.fail(`the escape \\${ch} is not one of jq's`);
    }
  }

  // The tokens of one interpolation, up to the `)` that closes it at depth zero; the list ends with its own
  // eof token. The `\(` is already consumed.
  readInterpolation() {
    const tokens = [];
    let depth = 0;
    for (;;) {
      this.skipSpace();
      if (this.atEnd()) this.fail('an interpolation that never closes');
      if (this.text[this.pos] === ')' && depth === 0) {
        this.pos += 1;
        tokens.push({ type: 'eof', value: null, start: this.pos, line: this.line });
        return tokens;
      }
      const token = this.readToken();
      if (token.type === 'punct' && token.value === '(') depth += 1;
      if (token.type === 'punct' && token.value === ')') depth -= 1;
      tokens.push(token);
    }
  }

  // A string token's parts: literal text runs (escapes decoded) and one token array per interpolation. A raw
  // newline inside a string is allowed. The opening quote is already consumed.
  readString(start, line) {
    const parts = [];
    let run = '';
    for (;;) {
      if (this.atEnd()) this.fail('a string that never closes');
      const ch = this.text[this.pos];
      if (ch === '"') {
        this.pos += 1;
        parts.push(run);
        return { type: 'string', value: parts, start, line };
      }
      if (ch === '\\') {
        const next = this.text[this.pos + 1];
        if (next === '(') {
          this.pos += 2;
          parts.push(run);
          run = '';
          parts.push(this.readInterpolation());
        } else if (next === undefined) {
          this.fail('a string that never closes');
        } else {
          this.pos += 2;
          run += this.readEscape(next);
        }
      } else {
        if (ch === '\n') this.line += 1;
        run += ch;
        this.pos += 1;
      }
    }
  }

  // A `$`: the special `$__loc__` keyword, a binding, or the bare punctuation of a pattern.
  readDollar(start, line) {
    const after = this.text[this.pos + 1] ?? '';
    if (this.text.startsWith('$__loc__', this.pos) && !isNameChar(this.text[this.pos + 9] ?? '')) {
      this.pos += 9;
      return { type: 'keyword', value: '$__loc__', start, line };
    }
    if (isNameStart(after)) {
      this.pos += 1;
      return { type: 'binding', value: this.readName(), start, line };
    }
    this.pos += 1;
    return { type: 'punct', value: '$', start, line };
  }

  // A `.`: a number (`.5`), a field (`.name`, a keyword may spell one), or the punctuation `..` or `.`.
  readDot(start, line) {
    const after = this.text[this.pos + 1] ?? '';
    if (isDigit(after)) return this.readNumber(start, line);
    if (isNameStart(after)) {
      this.pos += 1;
      return { type: 'field', value: this.readName(), start, line };
    }
    if (after === '.') {
      this.pos += 2;
      return { type: 'punct', value: '..', start, line };
    }
    this.pos += 1;
    return { type: 'punct', value: '.', start, line };
  }

  readToken() {
    const start = this.pos;
    const line = this.line;
    const ch = this.text[this.pos];
    if (ch === '"') {
      this.pos += 1;
      return this.readString(start, line);
    }
    if (ch === '.') return this.readDot(start, line);
    if (ch === '$') return this.readDollar(start, line);
    if (ch === '@') {
      if (!isNameStart(this.text[this.pos + 1] ?? '')) this.fail('@ not followed by a name');
      this.pos += 1;
      return { type: 'format', value: this.readName(), start, line };
    }
    if (isDigit(ch)) return this.readNumber(start, line);
    if (isNameStart(ch)) return this.readIdent(start, line);
    for (const punct of PUNCTUATION) {
      if (punct !== '.' && punct !== '$' && this.text.startsWith(punct, this.pos)) {
        this.pos += punct.length;
        return { type: 'punct', value: punct, start, line };
      }
    }
    return this.fail(`the character ${JSON.stringify(ch)} is not jq's`);
  }
}

// tokenize(text): the program text's tokens, ending with one `eof` token; a text jq cannot lex is a
// JqCompileError.
export function tokenize(text) {
  const lexer = new Lexer(text);
  const tokens = [];
  for (;;) {
    lexer.skipSpace();
    if (lexer.atEnd()) break;
    tokens.push(lexer.readToken());
  }
  tokens.push({ type: 'eof', value: null, start: lexer.pos, line: lexer.line });
  return tokens;
}
