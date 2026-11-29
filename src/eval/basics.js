// L04-basics: the basic filters, `.`, `|`, `,`, parentheses, number and string literals, string interpolation. Its
// row is in DESIGN.md "Leaves": prefix `.` `number` `string` `(`; infix `|` `,`; nodes Identity, Literal, Pipe,
// Comma, Template; and the shared exports parseTemplate and renderText.

import { dump } from '../core/dump.js';
import { evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';

// parseTemplate(p, token, wrap): the Template node of a string token; `wrap(node)` wraps each interpolation's node
// (the identity for a plain string; a format leaf pipes each into its Format node).
export function parseTemplate(p, token, wrap) {
  const parts = [];
  for (const part of token.value) {
    parts.push(typeof part === 'string' ? part : wrap(p.parseTokens(part)));
  }
  return { kind: 'Template', parts };
}

// renderText(value): a value as string interpolation and `tostring` write it: a string as it is, anything else as
// its jq JSON text (core/dump.js).
export function renderText(value) {
  return typeof value === 'string' ? value : dump(value);
}

function* evalIdentity(node, input) {
  yield input;
}

function* evalLiteral(node) {
  yield node.value;
}

function* evalPipe(node, input, env) {
  for (const mid of evaluate(node.left, input, env)) yield* evaluate(node.right, mid, env);
}

function* evalComma(node, input, env) {
  yield* evaluate(node.left, input, env);
  yield* evaluate(node.right, input, env);
}

// Interpolation multiplies out its parts in jq's order: the last part's outputs enclose the earlier parts',
// so "\( (1,2) )\( (3,4) )" reads 13, 23, 14, 24. The parts are walked backwards, each one prepending its
// text to the tail the parts after it built.
function* buildParts(parts, index, tail, input, env) {
  if (index < 0) {
    yield tail;
    return;
  }
  const part = parts[index];
  if (typeof part === 'string') {
    yield* buildParts(parts, index - 1, part + tail, input, env);
    return;
  }
  for (const value of evaluate(part, input, env)) {
    yield* buildParts(parts, index - 1, renderText(value) + tail, input, env);
  }
}

function* evalTemplate(node, input, env) {
  yield* buildParts(node.parts, node.parts.length - 1, '', input, env);
}

defineSyntax('prefix', '.', () => ({ kind: 'Identity' }));
defineSyntax('prefix', 'number', (p, token) => ({ kind: 'Literal', value: token.value }));
defineSyntax('prefix', 'string', (p, token) => parseTemplate(p, token, (node) => node));
defineSyntax('prefix', '(', (p) => {
  const node = p.parseQuery();
  p.expect(')');
  return node;
});
defineSyntax('infix', '|', (p, left, token) => ({ kind: 'Pipe', left, right: p.parseRight(token) }));
defineSyntax('infix', ',', (p, left, token) => ({ kind: 'Comma', left, right: p.parseRight(token) }));
defineNode('Identity', evalIdentity);
defineNode('Literal', evalLiteral);
defineNode('Pipe', evalPipe);
defineNode('Comma', evalComma);
defineNode('Template', evalTemplate);
