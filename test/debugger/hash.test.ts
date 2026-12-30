import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellPath, murmur2 } from '../../src/debugger/hash';
import vectors from './murmur_vectors.json';

test('murmur2 matches ipykernel.compiler.murmur2_x86', () => {
  for (const [text, withSeed, withZero] of vectors as [string, number, number][]) {
    assert.equal(murmur2(text, 3339675911), withSeed, JSON.stringify(text.slice(0, 20)));
    assert.equal(murmur2(text, 0), withZero);
  }
});

test('cellPath builds the dumpCell path', () => {
  const info = { hashMethod: 'Murmur2', hashSeed: 3339675911, tmpFilePrefix: '/tmp/ipykernel_1/', tmpFileSuffix: '.py' };
  const code = 'a = 1\nb = a + 41\nfor i in range(3):\n    a += i\nprint(a, b)\n';
  assert.equal(cellPath(code, info), '/tmp/ipykernel_1/4190453893.py');
  assert.equal(cellPath(code, { ...info, hashMethod: 'sha1' }), null);
  assert.equal(cellPath(code, {}), null);
});
