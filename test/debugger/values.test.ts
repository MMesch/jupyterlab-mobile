import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundNames, displayLines, enclosingStart, shorten, stillValid, stopValues, stripLine } from '../../src/debugger/values';

test('boundNames: assignments and friends', () => {
  const cases: [string, string[]][] = [
    ['a = 1', ['a']],
    ['a, b = 1, 2', ['a', 'b']],
    ['(a, *rest) = xs', ['a', 'rest']],
    ['a = b = 3', ['a', 'b']],
    ['x: int = 5', ['x']],
    ['x: int', []],
    ['total += n', ['total']],
    ['n //= 2', ['n']],
    ['for i in range(3):', ['i']],
    ['for k, v in d.items():', ['k', 'v']],
    ['with open(p) as f, lock:', ['f']],
    ['if (m := re.match(s)) is not None:', ['m']],
    ['print(a == b)', []],
    ['f(a=1, b=2)', []],
    ['a.b = 1', []],
    ['a[0] = 1', []],
    ['d = {"x": 1}', ['d']],
    ['s = "a = b"  # c = d', ['s']],
    ['def f(x=1):', []],
    ['import numpy as np', []],
    ['return x', []],
    ['if a <= b:', []],
    ['y = (a >= b)', ['y']],
    ['', []],
    // definitions with parameters (quiri, PureScript): the name, not the parameters
    ['speed p := norm p.vel', ['speed']],
    ['double x = x * 2', ['double']],
    ['ball := { name = "ball", mass = 0.45 }', ['ball']],
    ['not x == y', []]
  ];
  for (const [line, names] of cases) {
    assert.deepEqual(boundNames(line), names, line);
  }
});

test('stripLine removes strings and comments, keeps length', () => {
  const line = 'x = "a = b" + \'c\'  # d = e';
  const s = stripLine(line);
  assert.ok(!s.includes('a = b'));
  assert.ok(!s.includes('d = e'));
  assert.ok(s.startsWith('x = '));
});

test('shorten', () => {
  assert.equal(shorten('abc', 10), 'abc');
  assert.equal(shorten('a\n  b', 10), 'a b');
  assert.equal(shorten('abcdefghijk', 5), 'abcd…');
});

test('displayLines joins entries per line, uses endLine, drops stale lines', () => {
  const d = displayLines(
    [
      { line: 1, name: 'a', text: '1', fullText: '1', type: 'int' },
      { line: 1, name: 'b', text: 'b = 2', fullText: '2', type: 'int' },
      { line: 2, endLine: 4, name: 'f', text: '<fn>', fullText: '<fn>', type: 'function' },
      { line: 9, text: 'z = 0', fullText: '0', type: 'int' }
    ],
    5
  );
  // Several on a line say whose value is which (also when the kernel already
  // wrote "b = 2"); one alone is just the value.
  assert.deepEqual(d.map(x => [x.line, x.text]), [[1, 'a = 1 · b = 2'], [4, '<fn>']]);
});

test('stillValid', () => {
  assert.equal(stillValid(3, 3, false), true);
  assert.equal(stillValid(3, 4, false), false);
  assert.equal(stillValid(undefined, 4, false), true);
  assert.equal(stillValid(3, 3, true), false);
});

const vars = (o: Record<string, string>) =>
  new Map(Object.entries(o).map(([k, v]) => [k, { value: v, type: 'int' }]));

test('stopValues: lines before the stop, last binding wins', () => {
  const code = 'a = 1\nb = a + 41\na = 5\nprint(a, b)\n';
  const v = stopValues(code, 4, vars({ a: '5', b: '42' }));
  assert.deepEqual(v.map(x => [x.line, x.name, x.text]), [[2, 'b', '42'], [3, 'a', '5']]);
});

test('stopValues: nothing at or after the current line, unknown names skipped', () => {
  const code = 'a = 1\nb = 2\nc = 3\n';
  const v = stopValues(code, 2, vars({ a: '1', b: '2', c: '3' }));
  assert.deepEqual(v.map(x => x.line), [1]);
  assert.deepEqual(stopValues(code, 3, vars({ zz: '1' })), []);
});

test('stopValues: only the current function', () => {
  const code = 'x = 10\ndef f(n):\n    y = n * 2\n    return y\nf(3)\n';
  assert.equal(enclosingStart(code.split('\n'), 4), 3);
  const v = stopValues(code, 4, vars({ y: '6', n: '3', x: '10' }));
  assert.deepEqual(v.map(x => [x.line, x.name]), [[3, 'y']]);
});

test('stopValues: continuation lines are not statements', () => {
  const code = 'd = dict(\n    k=1,\n)\ne = 2\nprint(d)\n';
  const v = stopValues(code, 5, vars({ d: "{'k': 1}", e: '2', k: '9' }));
  assert.deepEqual(v.map(x => [x.line, x.name]), [[1, 'd'], [4, 'e']]);
});

test('stopValues: text shortened, fullText kept', () => {
  const long = 'x'.repeat(100);
  const v = stopValues('s = 1\nprint(s)', 2, vars({ s: long }), 20);
  assert.equal(v[0].text.length, 20);
  assert.equal(v[0].fullText, long);
});
