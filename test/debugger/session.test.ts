import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DebugSession, ICellSource, ITransport } from '../../src/debugger/session';
import { cellPath } from '../../src/debugger/hash';
import { IEvent, IResponse } from '../../src/debugger/protocol';

const SEED = 3339675911;
const PREFIX = '/tmp/ipykernel_7/';

/** A pretend kernel debugger, answering like ipykernel did when probed. */
class FakeKernel implements ITransport {
  log: [string, any][] = [];
  started = false;
  breakpoints = new Map<string, number[]>();
  stoppedThreads: number[] = [];
  caps: any = { supportsConditionalBreakpoints: true };
  silent = new Set<string>();
  frames: any[] = [];
  private _listeners = new Set<(e: IEvent) => void>();
  /** Events to emit just before the reply of a command. */
  beforeReply = new Map<string, IEvent[]>();

  info() {
    return {
      isStarted: this.started,
      hashMethod: 'Murmur2',
      hashSeed: SEED,
      tmpFilePrefix: PREFIX,
      tmpFileSuffix: '.py',
      breakpoints: [...this.breakpoints.entries()].map(([source, lines]) => ({
        source,
        breakpoints: lines.map(line => ({ line }))
      })),
      stoppedThreads: this.stoppedThreads,
      richRendering: true
    };
  }

  request(command: string, args: any, timeoutMs: number): Promise<IResponse> {
    this.log.push([command, args]);
    if (this.silent.has(command)) {
      return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs));
    }
    for (const e of this.beforeReply.get(command) ?? []) {
      this.emit(e);
    }
    const ok = (body?: any): IResponse => ({ success: true, command, body });
    switch (command) {
      case 'debugInfo':
        return Promise.resolve(ok(this.info()));
      case 'initialize':
        return Promise.resolve(ok(this.caps));
      case 'attach':
        this.started = true;
        return Promise.resolve(ok());
      case 'dumpCell':
        return Promise.resolve(ok({ sourcePath: cellPath(args.code, this.info()) }));
      case 'setBreakpoints':
        if (args.breakpoints.length) {
          this.breakpoints.set(args.source.path, args.breakpoints.map((b: any) => b.line));
        } else {
          this.breakpoints.delete(args.source.path);
        }
        return Promise.resolve(ok({ breakpoints: args.breakpoints.map((b: any) => ({ ...b, verified: true })) }));
      case 'stackTrace':
        return Promise.resolve(ok({ stackFrames: this.frames, totalFrames: this.frames.length }));
      case 'scopes':
        return Promise.resolve(ok({ scopes: [{ name: 'Locals', variablesReference: 7 }] }));
      case 'variables':
        return Promise.resolve(ok({ variables: [{ name: 'a', value: '1', type: 'int', variablesReference: 0 }] }));
      case 'disconnect':
        this.started = false;
        this.breakpoints.clear();
        return Promise.resolve(ok());
      case 'inlineValues':
        if (!this.caps.supportsInlineValues) {
          return Promise.resolve({ success: false, command, message: 'inlineValues not in [...]' });
        }
        return Promise.resolve(ok({ cellId: args.cellId, values: [{ line: 1, text: 'a = 1', fullText: '1', type: 'int' }] }));
      default:
        return Promise.resolve(ok());
    }
  }

  onEvent(listener: (e: IEvent) => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  emit(e: IEvent): void {
    for (const l of [...this._listeners]) {
      l(e);
    }
  }

  get listeners(): number {
    return this._listeners.size;
  }

  commands(): string[] {
    return this.log.map(([c]) => c);
  }
}

const tick = () => new Promise(r => setTimeout(r, 0));

function setup(cells: ICellSource[], timeout = 200) {
  const kernel = new FakeKernel();
  const session = new DebugSession(kernel, { cells: () => cells, timeout });
  return { kernel, session };
}

const CELLS: ICellSource[] = [
  { id: 'c1', code: 'a = 1\nb = 2\n' },
  { id: 'c2', code: 'def f(x):\n    y = x + 1\n    return y\n' },
  { id: 'c3', code: 'z = f(a)\nprint(z)\n' }
];

test('nothing is sent before start', async () => {
  const { kernel, session } = setup(CELLS);
  await session.setBreakpoints('c1', [2]);
  assert.deepEqual(kernel.log, []);
  assert.equal(kernel.listeners, 0);
  assert.equal(session.state, 'off');
});

test('fresh start: debugInfo, initialize, attach, breakpoints, configurationDone', async () => {
  const { kernel, session } = setup(CELLS);
  const states: string[] = [];
  session.stateChanged.connect(s => states.push(s));
  await session.setBreakpoints('c1', [2, 2, 0]);
  assert.equal(await session.start(), true);
  assert.deepEqual(kernel.commands(), [
    'debugInfo', 'initialize', 'attach', 'debugInfo', 'dumpCell', 'setBreakpoints', 'configurationDone'
  ]);
  assert.deepEqual(states, ['starting', 'running']);
  assert.deepEqual([...kernel.breakpoints.values()], [[2]]);
  assert.equal(kernel.log[1][1].linesStartAt1, true);
});

test('reload: started kernel restores breakpoints and the stop from debugInfo', async () => {
  const { kernel, session } = setup(CELLS);
  kernel.started = true;
  kernel.breakpoints.set(cellPath(CELLS[2].code, kernel.info())!, [2]);
  kernel.stoppedThreads = [1];
  kernel.frames = [{ id: 3, name: '<module>', line: 2, column: 1, source: { path: cellPath(CELLS[2].code, kernel.info())! } }];
  let stop: any = null;
  session.stopped.connect(s => (stop = s));
  await session.start();
  assert.ok(!kernel.commands().includes('initialize'));
  assert.ok(!kernel.commands().includes('configurationDone'));
  assert.deepEqual(session.breakpoints('c3'), [2]);
  assert.equal(session.hasForeignBreakpoints, false);
  assert.equal(session.state, 'stopped');
  assert.equal(stop.frames[0].line, 2);
  assert.equal(session.cellForPath(stop.frames[0].source.path), 'c3');
});

test('breakpoints in unknown sources are flagged as foreign', async () => {
  const { kernel, session } = setup(CELLS);
  kernel.started = true;
  kernel.breakpoints.set('/tmp/ipykernel_7/123.py', [1]);
  await session.start();
  assert.equal(session.hasForeignBreakpoints, true);
});

test('stopped event: stackTrace, frames mapped to cells by hash', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  const path = cellPath(CELLS[1].code, kernel.info())!;
  kernel.frames = [
    { id: 5, name: 'f', line: 2, column: 1, source: { path } },
    { id: 4, name: '<module>', line: 1, column: 1, source: { path: cellPath(CELLS[2].code, kernel.info())! } }
  ];
  const stops: any[] = [];
  session.stopped.connect(s => stops.push(s));
  kernel.emit({ event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
  await tick(); await tick();
  assert.equal(stops.length, 1);
  assert.equal(session.state, 'stopped');
  assert.equal(session.cellForPath(path), 'c2');
  assert.equal(session.cellForPath('/usr/lib/python3/json/__init__.py'), null);
  assert.deepEqual(kernel.log.find(([c]) => c === 'stackTrace')![1], { threadId: 1, startFrame: 0, levels: 20 });
});

test('step: leaves the stop, then the next stop arrives', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  kernel.frames = [{ id: 1, name: '<module>', line: 1, column: 1, source: { path: 'x' } }];
  kernel.emit({ event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
  await tick(); await tick();
  let continued = 0;
  session.continued.connect(() => continued++);
  assert.equal(await session.step('next'), true);
  assert.equal(session.state, 'running');
  assert.equal(continued, 1);
  kernel.frames = [{ id: 1, name: '<module>', line: 2, column: 1, source: { path: 'x' } }];
  kernel.emit({ event: 'stopped', body: { reason: 'step', threadId: 1 } });
  await tick(); await tick();
  assert.equal(session.stop!.frames[0].line, 2);
});

test('step: a stop event arriving before the reply is kept', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  kernel.frames = [{ id: 1, name: '<module>', line: 1, column: 1, source: { path: 'x' } }];
  kernel.emit({ event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
  await tick(); await tick();
  kernel.beforeReply.set('next', [
    { event: 'continued', body: { threadId: 1 } },
    { event: 'stopped', body: { reason: 'step', threadId: 1 } }
  ]);
  kernel.frames = [{ id: 1, name: '<module>', line: 2, column: 1, source: { path: 'x' } }];
  await session.step('next');
  await tick(); await tick();
  assert.equal(session.state, 'stopped');
  assert.equal(session.stop!.frames[0].line, 2);
});

test('variables are fetched lazily and cached until the stop ends', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  kernel.emit({ event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
  await tick(); await tick();
  assert.ok(!kernel.commands().includes('scopes'));
  await session.scopes(3);
  await session.scopes(3);
  await session.variables(7);
  await session.variables(7);
  assert.equal(kernel.commands().filter(c => c === 'scopes').length, 1);
  assert.equal(kernel.commands().filter(c => c === 'variables').length, 1);
  assert.deepEqual(kernel.log.find(([c]) => c === 'variables')![1], { variablesReference: 7 });
  await session.variables(7, 100, 100);
  assert.deepEqual(kernel.log.filter(([c]) => c === 'variables').pop()![1], { variablesReference: 7, start: 100, count: 100 });
  kernel.emit({ event: 'continued', body: { threadId: 1 } });
  await session.variables(7);
  assert.equal(kernel.commands().filter(c => c === 'variables').length, 3);
});

test('a request that never answers times out without breaking the session', async () => {
  const { kernel, session } = setup(CELLS, 50);
  await session.start();
  kernel.silent.add('richInspectVariables');
  const t = Date.now();
  assert.equal(await session.richInspect('a'), null);
  assert.ok(Date.now() - t < 1000);
  assert.equal(session.state, 'running');
});

test('editing a cell re-sends its breakpoints under the new path', async () => {
  const cells = CELLS.map(c => ({ ...c }));
  const { kernel, session } = setup(cells);
  await session.setBreakpoints('c1', [1]);
  await session.start();
  const old = cellPath(cells[0].code, kernel.info())!;
  cells[0].code = 'a = 10\nb = 2\n';
  await session.sourceChanged('c1');
  const now = cellPath(cells[0].code, kernel.info())!;
  assert.ok(!kernel.breakpoints.has(old));
  assert.deepEqual(kernel.breakpoints.get(now), [1]);
});

test('removing a cell clears its breakpoints in the kernel', async () => {
  const { kernel, session } = setup(CELLS);
  await session.setBreakpoints('c1', [1]);
  await session.start();
  await session.cellRemoved('c1');
  assert.equal(kernel.breakpoints.size, 0);
  assert.deepEqual(session.breakpoints('c1'), []);
});

test('toggleBreakpoint', async () => {
  const { session } = setup(CELLS);
  await session.toggleBreakpoint('c1', 2);
  await session.toggleBreakpoint('c1', 1);
  assert.deepEqual(session.breakpoints('c1'), [1, 2]);
  await session.toggleBreakpoint('c1', 2);
  assert.deepEqual(session.breakpoints('c1'), [1]);
});

test('stopping keeps breakpoints client-side and sends them again next time', async () => {
  const { kernel, session } = setup(CELLS);
  await session.setBreakpoints('c3', [1]);
  await session.start();
  await session.stopSession();
  assert.equal(session.state, 'off');
  assert.equal(kernel.listeners, 0);
  assert.equal(kernel.breakpoints.size, 0);
  assert.deepEqual(session.breakpoints('c3'), [1]);
  await session.start();
  assert.equal(kernel.breakpoints.size, 1);
});

test('kernel restart (reset) leaves a stop and forgets paths', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  kernel.emit({ event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
  await tick(); await tick();
  let continued = 0;
  session.continued.connect(() => continued++);
  session.reset();
  assert.equal(session.state, 'off');
  assert.equal(session.stop, null);
  assert.equal(continued, 1);
});

test('terminated event ends the session', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  kernel.emit({ event: 'terminated' });
  assert.equal(session.state, 'off');
});

test('inlineValues only when announced (or without a session when the kernel says so)', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  assert.equal(await session.inlineValues({ cellId: 'c1' }), null);
  assert.ok(!kernel.commands().includes('inlineValues'));
  // announced without a session (kernel_info): sent, but this kernel refuses
  assert.equal(await session.inlineValues({ cellId: 'c1' }, true), null);
  await session.stopSession();

  const b = setup(CELLS);
  b.kernel.caps = { supportsInlineValues: true, inlineValuesOptions: { atStop: false } };
  await b.session.start();
  assert.equal(b.session.supportsInlineValues, true);
  assert.deepEqual(b.session.inlineValuesOptions, { afterRun: true, atStop: false });
  const body = await b.session.inlineValues({ cellId: 'c1', code: CELLS[0].code });
  assert.equal(body!.values[0].text, 'a = 1');
});

test('inlineValues announced in debugInfo (reload, no initialize)', async () => {
  const { kernel, session } = setup(CELLS);
  kernel.started = true;
  const info = kernel.info.bind(kernel);
  kernel.info = () => ({ ...info(), supportsInlineValues: true, inlineValuesOptions: { afterRun: true } } as any);
  await session.start();
  assert.equal(session.supportsInlineValues, true);
});

test('exception stops carry the exception description', async () => {
  const { kernel, session } = setup(CELLS);
  await session.start();
  const req = kernel.request.bind(kernel);
  kernel.request = (c, a, t) =>
    c === 'exceptionInfo'
      ? Promise.resolve({ success: true, body: { exceptionId: 'ValueError', description: 'bad' } })
      : req(c, a, t);
  let stop: any = null;
  session.stopped.connect(s => (stop = s));
  kernel.emit({ event: 'stopped', body: { reason: 'exception', threadId: 1 } });
  await tick(); await tick(); await tick();
  assert.equal(stop.description, 'ValueError: bad');
});

test('a one-off stop asked for while the debugger starts is sent once it has started', async () => {
  const cells = [{ id: 'c1', code: 'a = 1\nb = 2' }];
  const { kernel, session } = setup(cells);
  // A slow kernel: start is still going when |▶ asks for the stop.
  const slow = kernel.request.bind(kernel);
  kernel.request = (c, a, t) => new Promise(r => setTimeout(() => r(slow(c, a, t)), 5));
  const started = session.start();
  await tick();
  assert.equal(session.state, 'starting');
  const asked = session.stopOnceAt('c1', 1);
  await Promise.all([started, asked]);
  assert.deepEqual([...kernel.breakpoints.values()], [[1]], 'the one-off line reached the kernel');
  // a second start while starting is the same start
  assert.equal(await session.start(), true);
  await session.clearOneOff();
  assert.equal(kernel.breakpoints.size, 0);
});

test('supportedSteps: all steps unless the kernel lists them; Next always', async () => {
  const { supportedSteps } = await import('../../src/debugger/protocol');
  assert.deepEqual([...supportedSteps(undefined)].sort(), ['next', 'stepIn', 'stepOut']);
  assert.deepEqual([...supportedSteps({})].sort(), ['next', 'stepIn', 'stepOut']);
  assert.deepEqual([...supportedSteps({ supportedSteps: ['next'] })], ['next']);
  assert.deepEqual([...supportedSteps({ supportedSteps: ['stepOut'] as any })].sort(), ['next', 'stepOut']);
  assert.deepEqual([...supportedSteps({ supportedSteps: ['bogus'] as any })].sort(), ['next', 'stepIn', 'stepOut']);
});

test("a cell ending drops only its own one-off stop, not one asked for another cell meanwhile", async () => {
  const cells = [{ id: 'A', code: 'x = 1' }, { id: 'B', code: 'y = 2\nz = 3' }];
  const { kernel, session } = setup(cells);
  await session.start();
  await session.stopOnceAt('A', 1);
  await session.stopOnceAt('B', 1); // |▶ on B while A still runs
  await session.clearOneOff('A'); // A ends
  assert.equal(kernel.breakpoints.size, 1, "B's first-line stop is still in the kernel");
  assert.equal(session.hasOneOff, true);
  await session.clearOneOff();
  assert.equal(kernel.breakpoints.size, 0);
});
