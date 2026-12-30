import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellFrameIndex, placeOf, shouldStepOut } from '../../src/debugger/stops';

const cells = new Set(['/tmp/ipykernel_1/123.py']);
const inCell = (p?: string) => !!p && cells.has(p);

test('cellFrameIndex: topmost frame in a cell', () => {
  const frames = [
    { line: 702, source: { path: '/lib/traitlets.py' } },
    { line: 3, source: { path: '/tmp/ipykernel_1/123.py' } },
    { line: 9, source: { path: '/tmp/ipykernel_1/123.py' } }
  ];
  assert.equal(cellFrameIndex(frames, inCell), 1);
  assert.equal(cellFrameIndex(frames.slice(0, 1), inCell), -1);
  assert.equal(cellFrameIndex([], inCell), -1);
});

test('placeOf: file and line', () => {
  assert.equal(placeOf({ line: 702, source: { path: '/usr/lib/python3/traitlets/traitlets.py' } }), 'traitlets.py:702');
  assert.equal(placeOf({ line: 5, source: { path: 'C:\\lib\\json\\__init__.py' } }), '__init__.py:5');
  assert.equal(placeOf({ line: 0, name: '<frozen>' }), '<frozen>');
  assert.equal(placeOf(null), 'unknown code');
});

test('shouldStepOut: only after steps, outside the notebook, a few times', () => {
  assert.equal(shouldStepOut('step', false, true, 0), true);
  assert.equal(shouldStepOut('step', true, true, 0), false);
  assert.equal(shouldStepOut('breakpoint', false, true, 0), false);
  assert.equal(shouldStepOut('exception', false, true, 0), false);
  assert.equal(shouldStepOut('step', false, false, 0), false);
  assert.equal(shouldStepOut('step', false, true, 10), false);
  assert.equal(shouldStepOut('step', false, true, 2, 3), true);
});
