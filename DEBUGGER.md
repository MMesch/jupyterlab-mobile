# A light debugger for jupyterlab-mobile

Status: **in progress**. Section 4 (the `inlineValues` request) is the part
a kernel implements. It was reviewed from the kernel side in issue #1;
values without a debug session come from issue #2.

## 1. What it is

A separate plugin of jupyterlab-mobile, `jupyterlab-mobile:debugger`, with
its own settings. It ships in every jupyterlab-mobile install, is on by
default, and can be disabled on its own
(`jupyter labextension disable jupyterlab-mobile:debugger`).

**It appears only on mobile**, that is, only while the mobile layout is
active. The one exception is values beside lines for kernels that offer
them without a debug session (section 4.1): those show on desktop too
(issue #3), because they never start the kernel's debugger and so never
touch JupyterLab's. Settings: `desktopValues` (default on) and
`valueLanguages` (only these languages; empty means every kernel that
offers values). It uses that layout's bottom bars and sheets. On a desktop-sized
screen, JupyterLab's own debugger, which JupyterLab 4 and Notebook 7 always
include, stays in charge, and this plugin shows nothing. That way there is
never a second Debug button, and the two never drive the kernel's debugger
at the same time.
- **Layout switches off** (a tablet turned to landscape, or a window made
  wider): a running session of ours is stopped with `disconnect`. Its
  breakpoints are remembered, and sent again the next time it is turned
  on.
- **JupyterLab's debugger already on for this kernel** (for example from a
  desktop session): Debug asks before taking over (see section 7).

It works wherever the mobile layout does: JupyterLab 4 and JupyterLite's
lab interface. The mobile layout isn't active in Notebook 7's interface
(`/notebooks`), so there JupyterLab's debugger is used (see "Notebook 7"
in section 7). It needs `IMobileLayout`, `INotebookTracker` and the kernel
connection from `@jupyterlab/services`.
It does not use JupyterLab's debugger panel, sidebar or gutter
(`@jupyterlab/debugger`), and none of its code. jupyterlab-ripple's code
isn't used either.

It works with any kernel that implements the Jupyter Debug Protocol (the
Debug Adapter Protocol, DAP, carried in `debug_request` / `debug_reply` on
the control channel and `debug_event` on IOPub).

### What the user sees

Stepping through a cell is an action on that cell, not a mode: the typical
user is a student or researcher working out what a cell does, changing it
and trying again. There is one way to step, and no separate debugger mode.

- **Step through** (an icon of code lines with a pointer, quiet, beside each
  code cell's ▶): shown only when the kernel supports debugging. Tapping it
  starts the cell paused on its first line that runs code (blank lines,
  line comments as the editor's language mode declares them in
  `commentTokens`, and IPython magics for Python kernels are skipped). ▶ always just runs.
- **The kernel's debugger is attached on the first step** (asking first if
  another window is debugging this kernel) **and let go once nothing needs
  it**: 1.5 s after a run ends with nothing paused, no step on its way, no
  breakpoint left and no cell running. An attached debugger slows code down
  a little, so it is on only while you step or have breakpoints.
- **The first-line stop** is a one-off: sent with the cell's breakpoints
  (`setBreakpoints`) before the cell runs, removed when you step or
  continue (requests stay in order, never during the stop) or when the
  cell ends, and never listed or saved as one of your breakpoints.
- **Breakpoints:** the cell being stepped, the one paused in and cells with
  breakpoints show line numbers (no other editor changes); tap one to
  set a breakpoint, and again to remove it. Breakpoints keep the debugger
  attached, so ▶, Run all and Restart & run stop at them too. Removing the
  last one lets the debugger go. They are kept per notebook in this browser
  and sent again the next time the debugger is attached.
- **When execution stops:**
  - The current line is highlighted in its cell, and the cell scrolls into
    view.
  - **Variables so far**, a small panel below the paused cell (above its
    outputs): the names the cell's lines before the current one have
    bound, with their values; inside a function, that frame's locals.
    Names that changed with the last step are marked. Tapping a row opens
    the value in full. The panel dims while the code runs on and goes when
    the cell ends.
  - **The step controls are on the paused cell**, at its top right, where
    its ▶ was: **Again** (only once the cell is edited), **Continue**,
    **Out**, **Into**, then the cell's own ▶, which is now **Next** (run
    this line, stop at the next) in the debugger's colour. So the step a
    reader takes most is the button they already tapped, and all controls
    are together beside the code. While paused, the cell's head stays at
    the top of the notebook as its lines scroll by. Pausing moves nothing.
  - Stopped outside the notebook (in a library), the calling cell keeps
    the controls; its ▶ is hidden and **Out** is the main one.
  - Only the steps the kernel offers are shown (`supportedSteps`, below).
  - The notebook bar doesn't change. **All variables ›** in the panel below
    the cell opens the drawer, for the whole namespace and the call stack.
    Only with no cell to put the controls on (stopped outside, called from
    no cell) does the bar become Into / Out / Continue / Variables.
- **Changing the paused cell:** the paused cell can be edited without
  turning Edit on. The paused line follows the edits, and once the cell
  differs from what is running, **Again** appears among the cell's
  controls: it interrupts the run (if the kernel is still running it), then runs the edited cell again and pauses at the
  same line (variables from earlier cells are kept), so a fix can be tried
  without starting over.
- **Tab completion while paused:** the kernel is busy running the paused
  cell and can't answer its usual completion requests, so Tab asks the
  paused frame instead (DAP `completions`): everything that exists at the
  paused line, including what earlier lines and cells defined. Only when
  the kernel announces `supportsCompletionsRequest`; otherwise the
  kernel's own completion answers (a kernel idle while paused can).
- **Variables** opens a bottom sheet, half-height and draggable to full,
  listing the stopped frame's local and global variables. Rows expand on
  tap, and children are fetched only when a row is opened. A long press on
  a row shows it in full (`richInspectVariables`, when the kernel says
  `richRendering`). A **Call stack** tab lists frames, and tapping a frame
  switches to it.
- **Values beside lines:** each line's value is shown faintly at the end of
  the line. Tapping a value opens it in full in the sheet.
  - Kernels with `inlineValues` (section 4) provide them after every run,
    for the cells on screen, and at stops; those that need a debug session
    for it, only while the debugger is attached (while stepping).
  - With other kernels, values appear only at stops. They are worked out
    from the stopped frame's variables (section 5).

### What it does and doesn't cost

- **Nothing runs while the debugger is off:** no requests, no listeners on
  IOPub, and no hashing. The one exception is a kernel that announces
  inline values without a debug session (section 4.1). For such a kernel,
  one `inlineValues` request is sent after a cell runs, if the cell is on
  screen.
- **Turning it on** costs one `debugInfo` request, then `initialize` and
  `attach` if needed, then one `dumpCell` plus one `setBreakpoints` per
  cell that has breakpoints.
- **No polling.** Stops come as `stopped` events.
- **Lazy requests:**
  - At a stop: `stackTrace` for the top 20 frames only. `scopes` and
    `variables` are requested only when the sheet is open or the
    stop-values fallback is shown, and only for the selected frame.
  - Variable children: only when expanded, rendered 100 at a time (fetched in pages only for large ones, see section 3).
  - `inlineValues`: only for cells on screen. Cells scrolled into view
    later are asked for when they appear.
- **Turning it off** sends `disconnect`, which also drops the breakpoints
  kernel-side.

## 2. Finding out whether a kernel can debug

From the `kernel_info_reply` (JupyterLab's `kernel.info`), either of:

- `"supported_features": [..., "debugger", ...]` (JEP 92; ipykernel 7 and
  xeus-python 0.19 send this, *not* the older flag);
- `"debugger": true` (older kernels).

Checked here: ipykernel 7.4 sends `supported_features: ["kernel subshells",
"debugger"]`, and xeus-python 0.19 sends `supported_features:
["debugger"]`. Neither sends `debugger: true`.

## 3. Messages used

Every request is a DAP request in `debug_request`: `{type: "request", seq,
command, arguments}`. The reply's `content` is the DAP response:
`{type: "response", request_seq, success, command, body, message?}`. Every
request has a timeout (10 s by default), and on timeout the client carries
on without that answer. xeus-python 0.19.0 never answers
`richInspectVariables`.

### Starting

| request | arguments | used for |
|---|---|---|
| `debugInfo` | `{}` | `isStarted`, `breakpoints` (per source), `stoppedThreads` (resume a stop after a reload), `hashMethod`/`hashSeed`/`tmpFilePrefix`/`tmpFileSuffix` (map a source path back to a cell), `richRendering`, `exceptionPaths` |
| `initialize` | `{clientID: "jupyterlab-mobile", clientName, adapterID: "python"` (or the kernel's language)`, pathFormat: "path", linesStartAt1: true, columnsStartAt1: true, supportsVariableType: true, supportsVariablePaging: true, supportsRunInTerminalRequest: false, locale}` | capabilities, including `supportsInlineValues` (section 4) and `exceptionBreakpointFilters` |
| `attach` | `{}` | starts the debugger. The kernel then sends the `initialized` event |
| `dumpCell` | `{code}` | the cell's `sourcePath`, needed before setting breakpoints in it |
| `setBreakpoints` | `{source: {path}, breakpoints: [{line}], sourceModified: false}` | one per cell with breakpoints, sent again when its breakpoints or its code change (debounced 300 ms). `[]` when a cell loses its last breakpoint or is deleted |
| `setExceptionBreakpoints` | `{filters: ["uncaught"]}` | only if the user turns on "Stop on errors" (setting) |
| `configurationDone` | `{}` | after the breakpoints |

`initialize` and `attach` are skipped when `debugInfo` says `isStarted`, for
example after a page reload. The breakpoints in `debugInfo` are then the
truth.

### Stops

| message | used for |
|---|---|
| event `stopped` `{reason, threadId, hitBreakpointIds?}` | enter the stopped state |
| event `continued` `{threadId}` | leave it |
| event `initialized`, `terminated` | session state |
| events `module`, `output`, `thread`, `debugpySockets`, … | ignored |
| `stackTrace` `{threadId, startFrame: 0, levels: 20}` | the current line: `stackFrames[0].line` in `source.path`, mapped to a cell |
| `scopes` `{frameId}` | only when the sheet is open or stop values are shown |
| `variables` `{variablesReference}` | the same, plus expanded rows. Paged (`start`, `count: 100`) only for variables whose `indexedVariables`/`namedVariables` say they are large: xeus-python 0.19 never answers a paged request. Otherwise rows are rendered 100 at a time |
| `richInspectVariables` `{variableName, frameId}` | "show in full" for a variable, when `richRendering` |
| `exceptionInfo` `{threadId}` | the message shown when `reason` is `exception` |
| `continue`, `next`, `stepIn`, `stepOut` `{threadId}` | the step bar |
| `completions` `{frameId, text, column}` | Tab while paused (the kernel says `supportsCompletionsRequest`) |
| `pause` `{threadId}` | not used at first (a running cell is interrupted from the notebook bar) |

**Mapping a source path to a cell:**
- Paths from `dumpCell` are remembered.
- For a path the client hasn't seen (for example after stepping into a
  function defined in another cell), the client hashes each code cell's
  source with `hashMethod` and `hashSeed` (Murmur2, 32-bit, as in
  `debugInfo`), and compares `tmpFilePrefix + hash + tmpFileSuffix`. This
  is done only on that miss, and the result is cached by source.
- A frame outside the notebook (a library, another module) is shown in the
  call stack without a highlight. The current line is the topmost frame
  that is in a cell; when that isn't the top frame, a short note says where
  the debugger is ("Stopped in helper.py:5, called from the marked line")
  and Out becomes the main action of the step bar.
- **A step that stops with no frame in any cell** (xeus-python 1.0 in
  JupyterLite steps from top-level code into traitlets, issue #7): the
  client sends `stepOut` again, up to 10 times in a row, until a cell frame
  is back (setting `stepOutOfLibraries`, default on). Only after a step,
  never at a breakpoint or an exception. If it is still outside, or the
  setting is off, the note says "Stopped outside the notebook, in
  traitlets.py:702", Out is the main action, and the Variables sheet shows
  that frame.

### Stopping

| request | used for |
|---|---|
| `disconnect` `{restart: false, terminateDebuggee: false}` | turning the debugger off. `terminateDebuggee: true` would end the kernel process (debugpy) |

After a kernel restart, the session is started again from `debugInfo` if
the debugger is still on.

### Running cells while stopped

When execution stops, the kernel's shell is busy with the stopped
`execute_request`.
- Run all and Autorun wait for the stopped cell to finish; Autorun
  doesn't queue new cells while stopped.
- Reactive runs (jupyterlab-reactive) can pause their scheduling between
  `IMobileDebugger.stopped` and `continued`.

These are the only places where the debugger and the rest of the extension
meet.

### Verified here

ipykernel 7.4.0 (with debugpy 1.8.23) and xeus-python 0.19.0, both from
pip, both driven over the control channel:

- `initialize`, `attach`, `debugInfo`, `dumpCell`, `setBreakpoints`,
  `configurationDone`, `stopped`, `stackTrace`, `scopes`, `variables`,
  `evaluate`, `next`, `stepIn`, `stepOut` and `continue` behave as above
  on both.
- `dumpCell` paths are `tmpFilePrefix + murmur2(code, hashSeed) + ".py"`.
  Both kernels use the same seed, 3339675911.
- An unknown command is refused:
  - ipykernel answers `success: false`, with a message listing the
    commands it knows;
  - xeus-python 0.19.0 never answers `richInspectVariables`, whether
    stopped or not.

### Which steps a kernel has: `supportedSteps`

DAP has no way to say a kernel lacks Step Into or Step Out. A kernel can
list its steps in the `initialize` response's capabilities (an extension,
like `supportsInlineValues`):

```json
{ "supportedSteps": ["next", "stepOut"] }
```

Values are `next`, `stepIn`, `stepOut`. Missing: all three. Next is
always offered; Continue always. A kernel that steps by whole items and
has no calls to go into (quiri) can say `["next"]`; one that steps into an
item line by line but not into calls, `["next", "stepOut"]`.

## 4. The optional `inlineValues` request

Values beside lines, after a run and at stops. It is a custom DAP request,
like the Jupyter-specific `dumpCell` and `debugInfo`.

### 4.1 Announcing it

The kernel adds two fields to the **`initialize` response** body (the
debugger capabilities), and repeats them in the **`debugInfo` response**
body. A page reloaded during a session skips `initialize`, so it learns
them from `debugInfo` (issue #1):

```json
{
  "supportsInlineValues": true,
  "inlineValuesOptions": {
    "afterRun": true,
    "atStop": true
  }
}
```

- `supportsInlineValues` (boolean, required to use the request).
- `inlineValuesOptions` (optional, both default `true`):
  - `afterRun`: values are available for a cell after it ran while the
    debugger was on (section 4.4).
  - `atStop`: values are available for the stopped frame's cell, as of the
    stop.

**Without a debug session (issue #2).** A kernel that can answer
`inlineValues` without `attach` says so in its **`kernel_info_reply`**,
because `initialize` and `debugInfo` aren't exchanged while the debugger is
off. Either of these works:

- `"supported_features": [..., "inline_values"]` (in the style of JEP 92;
  recommended);
- `"inline_values": true` (a top-level field).

For such a kernel, clients send `inlineValues` after a cell runs even when
the debugger is off. The request and reply are the same; there is no
`frameId`, because there is no stop.

Clients send `inlineValues` only to kernels that announce it in one of
these ways.

### 4.2 Request

```json
{
  "type": "request",
  "seq": 42,
  "command": "inlineValues",
  "arguments": {
    "cellId": "b7e0c2a4-…",
    "code": "a = 1\nb = a + 41\n…",
    "source": {"path": "/tmp/ipykernel_10870/4190453893.py"},
    "frameId": 6,
    "maxTextLength": 40,
    "maxFullTextLength": 10000
  }
}
```

The cell is identified by at least one of these:

- `cellId` (string): the nbformat cell id, the same one the frontend sends
  as `metadata.cellId` in the cell's `execute_request`. Preferred.
- `source` (DAP `Source`): the path from `dumpCell`. Breakpoints use the
  same path.
- `code` (string): the cell's source. The kernel uses the last execution of
  exactly this code.

If more than one is given, they refer to the same cell, and the kernel uses
the first it can resolve, in this order: `cellId`, `source`, `code`.

Optional arguments:

- `frameId` (integer): the values as of this stopped frame, from a
  `stackTrace` reply. Without it, the values are from the cell's last
  completed run.
- `maxTextLength` (integer, default 40): the longest `text`, in characters.
- `maxFullTextLength` (integer, default 10000): the longest `fullText`, in
  characters.

### 4.3 Response

```json
{
  "type": "response",
  "request_seq": 42,
  "success": true,
  "command": "inlineValues",
  "body": {
    "cellId": "b7e0c2a4-…",
    "executionCount": 7,
    "values": [
      {"line": 1, "name": "a", "text": "1",  "fullText": "1",  "type": "int"},
      {"line": 2, "name": "b", "text": "42", "fullText": "42", "type": "int"},
      {"line": 4, "name": "a", "text": "4",  "fullText": "4",  "type": "int", "count": 3},
      {"line": 6, "text": "DataFrame (3, 2)",
       "fullText": "   x  y\n0  1  4\n1  2  5\n2  3  6",
       "type": "pandas.DataFrame"}
    ]
  }
}
```

`body.values` is a list, ordered by line. A line may have several entries
(issue #1: `a := 1; b := 2`): they are kept in order, and the client shows
them joined, each with its `name` (`a = 1 · b = 2`). Each entry has:

| field | | |
|---|---|---|
| `line` | integer, required | line in the cell, counted from 1 (or from 0 if the client's `initialize` said `linesStartAt1: false`). The first line of the statement the value belongs to |
| `endLine` | integer, optional | the statement's last line, for statements that span several lines. The value is shown at the end of `endLine`. Without it, at `line` |
| `text` | string, required | short, one line, at most `maxTextLength` characters, already shortened by the kernel (ending with `…` if cut). Shown faintly at the end of the line |
| `fullText` | string, required | the full value, may span lines, at most `maxFullTextLength` characters. Shown when the value is tapped |
| `type` | string, required | the value's type, as the language names it (`int`, `str`, `pandas.DataFrame`). Shown in the full view; `""` if unknown |
| `name` | string, optional | what the value belongs to (`a`, `a, b`, `df.shape`), for the full view's title |
| `count` | integer, optional | how many times the line ran (loops). The value is from the last time |
| `variablesReference` | integer, optional | when stopped (`frameId` given): a DAP reference whose children can be fetched with `variables`. `0` or absent: nothing to expand |

Optional fields of `body`:

- `cellId`: echoed, to match replies to cells.
- `executionCount`: the `execution_count` of the run the values come from.
  The client shows the values only if it equals the cell's current prompt
  number and the cell hasn't been edited since that run.

What a line's value is, is up to the kernel. Recommended:

- A line that binds one name: the value alone as `text` (`1`), with the
  name in `name`. The line already starts with the name, so `a = 1`
  beside `a = x` would say it twice (issue #10).
- A line that binds several names: one entry per name, each with its
  value as `text` and the name in `name`; the client shows them as
  `a = 1 · b = 2`. (A kernel that already writes `a = 1` in `text` isn't
  named twice.)
- An expression statement: its value.
- Lines that didn't run, or have no value (`import`, `def`, `pass`): no
  entry.

**No values:** `success: true` with `values: []`. This covers a cell that
hasn't run since the debugger was turned on, and a cell that ran but bound
nothing.

**Errors:** `success: false` with a `message`, for example `"unknown
cell"` or `"frame not found"`. The client treats it as no values.

### 4.4 When kernels keep values

A kernel that announces values in `kernel_info_reply` keeps them for every
run, and answers without a debug session. Other kernels keep values only
while the debugger is started (between `attach` and `disconnect`), for
runs that happen in that time, so they do the work only when someone is
looking. `disconnect` may drop them.

A kernel may keep only the last run of each cell. Clients ask for a cell
right after its `execute_reply` if it is on screen, and otherwise when it
scrolls into view. They never ask for every cell at once.

### 4.5 What the client does

- After a cell's `execute_reply`, if the cell is on screen, and either the
  debugger is on with `afterRun` set, or the kernel announced values
  without a session: one `inlineValues` request,
  `{cellId, code, maxTextLength}`.
  `fullText` comes in the same reply, because a tap should open at once.
  - Kernels that keep `fullText` expensive can return it truncated to
    `maxFullTextLength`. A client can send `maxFullTextLength: 0` and ask
    again for one line when it is tapped (an empty `fullText` then means
    "ask again"). The mobile client asks for everything at once.
- At a stop, if `atStop` is set: one request with `frameId` for the stopped
  frame's cell. It replaces the stop-values fallback for that cell.
- Editing a cell hides its values until it runs again.

### Decisions from the review (issues #1 and #2)

1. **`debugInfo` repeats the announcement:** yes (section 4.1).
2. **Several values per line:** allowed, in order, and joined by the
   client (section 4.3).
3. **Values with the debugger off:** for kernels that announce it in
   `kernel_info_reply` (section 4.1). Other kernels get nothing while the
   debugger is off.
4. **`endLine`:** added (section 4.3). quiri's `LineValue` maps directly:
   `short` to `text`, `full` to `fullText`.

## 5. Values at stops, for kernels without `inlineValues`

At a stop, for the stopped frame's cell only, and for lines up to the
current line:

1. Fetch the frame's variables: one `scopes` request, then one `variables`
   request for the first scope (Locals), plus Globals when the frame is
   `<module>`. Nothing is expanded.
2. For each line, find the names it binds: assignment targets, `for`
   targets, `with … as`, augmented assignments, walrus. This uses the
   editor's syntax tree when there is one, and a simple tokenizer
   otherwise.
3. Show the value from the variables (alone for one name, `a = 1 · b = 2`
   for several), shortened to 40 characters, for names that exist. If several lines bind the same name, only the
   last of those lines up to the current line shows it.

The mapping (step 2 and 3) is plain TypeScript with no JupyterLab imports,
and unit-tested in Node.

## 6. Code layout

```
src/debugger/
  protocol.ts    DAP and Jupyter debug types (requests used, events, inlineValues,
                 supportedSteps)
  session.ts     debug session state machine, no JupyterLab imports:
                 off → starting → running ⇄ stopped → off; breakpoints per cell,
                 one-off first-line stops; path ↔ cell map; request queue with timeouts
  hash.ts        Murmur2 (32-bit) for path → cell, written here, no imports
  values.ts      line → value mapping: inlineValues replies, stop fallback (section 5)
  stops.ts       stops outside the notebook: which frame, where, when to step out
  kernel.ts      the session's transport: IKernelConnection.requestDebug + IOPub debug_event
  controller.ts  one notebook: attach on the first step, let go when idle; stops,
                 values, Again, the paused cell
  editor.ts      CodeMirror: line numbers, breakpoints, current line, values beside lines
  steps.ts       the step controls on the paused cell (Again, Continue, Out, Into)
  locals.ts      Variables so far, below the paused cell
  drawer.ts      the Variables drawer (whole namespace, call stack, a value in full)
  completion.ts  Tab while paused (DAP completions)
  plugin.ts      jupyterlab-mobile:debugger (IMobileLayout, INotebookTracker)
schema/debugger.json   settings: enabled, inlineValues, desktopValues, valueLanguages,
                       stepOutOfLibraries, stopOnErrors, maxTextLength, requestTimeout
test/debugger/   Node unit tests (session, hash vs. Python's, values, stops)
```

## 7. Works with the rest

- **Mobile layout (`IMobileLayout`, required):**
  - Debug is an action in the notebook bar, the step bar replaces the
    notebook bar while stopped, and Variables is a bottom sheet.
  - The plugin is active only while the layout is: `activeChanged` turns
    it on and off.
- **Notebook 7:** the mobile layout doesn't run in Notebook 7's interface,
  so neither does this debugger; JupyterLab's own is used there. Bringing
  it to Notebook 7 on phones would first need the mobile layout to support
  Notebook 7's shell.
- **jupyterlab-reactive** (which took over the run plans this extension
  used to have):
  - The debugger provides a token, `IMobileDebugger` (state, stopped and
    continued signals, and `inlineValues(cell)`), so jupyterlab-reactive can
    ask for values after its own runs, and pause its scheduling while
    stopped (issue #4). `inlineValues(cell)` also works with the debugger
    off, for kernels that announce values without a session.
- **A kernel's own extension that draws values beside lines** (quiri, issue
  #6) can step aside while this plugin shows them:
  - `IMobileDebugger.showsValues(panel)` and the signal `showsValuesChanged`
    `{panel, shows}` say whether values are shown in that notebook now
    (layout, `inlineValues`, `desktopValues`, `valueLanguages`, the kernel's
    support and the debugger's state).
  - For CSS, the notebook panel has the class `jpm-mod-values` at the same
    times, before any value has arrived, so nothing shows twice or
    flickers: `.jp-NotebookPanel.jpm-mod-values .my-hint { display: none }`.
  - The values themselves are `.jpm-dbg-value` elements; that class name is
    stable too.
- **JupyterLab's own debugger:** both talk to the same kernel-side
  debugger, which has one set of breakpoints, so they shouldn't both be on
  for one notebook. If JupyterLab's debugger is already started for the
  kernel (`debugInfo.isStarted` with breakpoints this client didn't set),
  Debug asks before taking over.

## 8. JupyterLite

**Pyodide kernel (jupyterlite-pyodide-kernel 0.9):** no debugging.
- Its `kernel_info_reply` (built in its worker) has no `debugger` flag and
  no `supported_features`.
- JupyterLite 0.9's kernel base doesn't route `debug_request` at all.

**xeus-python in JupyterLite:** debugging is new as of December 2026.
- **xeus-python 1.0.0** (24 Dec) replaced debugpy with *swatter*, and added
  the debugger to the Wasm kernel (xeus-python #726).
- **xeus-lite 6.0** has `xdebugger_emscripten`. While stopped, it fetches
  control messages synchronously, the way `input()` gets stdin.
- **jupyterlite-xeus 8.0.0** (18 Dec) delivers those messages to a stopped
  kernel in one of two ways:
  - with `SharedArrayBuffer`: the page must be cross-origin isolated
    (COOP/COEP headers);
  - through the service worker's debugger hook
    (`registerDebuggerHandler`), which is in JupyterLite 0.10.0a1 but not
    in 0.9.0.

  Without either, it turns the kernelspec's `debugger` flag off.

So today, debugging in the browser needs:
- JupyterLite 0.10 (alpha), or a cross-origin-isolated site;
- jupyterlite-xeus 8;
- xeus-python 1.0 from emscripten-forge.

**Checked in issue #5** (headless Chrome, 2026-12-30): xeus-python 1.0.0
from the `emscripten-forge/6x` channel (the `4x` and `dev` channels stop at
0.19), jupyterlite-xeus 8.0.0 and JupyterLite 0.10.0a1, served with
cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`). `debugInfo` matches the
server kernels (Murmur2, seed 3339675911, `/tmp/xpython_42/…py`);
breakpoints, `stopped`, `stackTrace`, `scopes`, `variables`, `next`,
`continue` and `disconnect` all work. With JupyterLite 0.9.0 the same site
stops at the breakpoint, but nothing is answered while stopped: 0.9 queues
control messages behind the running cell, and 0.10 gives the control
channel its own lock. The recipe is in the issue. This session can't reach
prefix.dev, so the mobile debugger's own end-to-end test hasn't run against
that site yet.

**Other xeus kernels:**
- xeus-r: a design for debugger support is open (xeus-r #250), not
  released.
- xeus-cpp: work on an LLDB-based debugger for its native kernel, not the
  Wasm one.

**quiri** (formerly qurio): its kernels speak the protocol (mmesch/quiri, then named qurio, 8bbf622), in
JupyterLite (0.8, without 0.10: its stops are replays, the cell runs to the
end and the debugger then stops in it) and on the server: breakpoints,
`stackTrace`, `scopes`, `variables`, `next`, `continue`, `inspectVariables`
and `inlineValues` with `endLine`, also without a session (`inline_values:
true` in `kernel_info`). Cell paths follow ipykernel's scheme
(`/quiri/cells/<murmur2>.qi`, same seed). The client needs nothing
JupyterLite-specific beyond what the kernel announces.

## 9. Testing plan

- **Unit (Node, no JupyterLab):**
  - session state transitions, including reload with `isStarted` and
    `stoppedThreads`, a kernel restart, timeouts, and events out of order;
  - Murmur2 against values computed by ipykernel's own implementation;
  - `values.ts` (inlineValues replies, `executionCount` checks, stop
    fallback name extraction).
- **End to end (Playwright, headless Chromium):**
  - kernels: JupyterLab 4.7 with ipykernel 7 (debugpy) and xeus-python
    (0.19 from pip; 1.0 from conda-forge if it installs);
  - scenario: set a breakpoint by tapping a line number, run, stop on the
    line, step over, step in, step out, read a variable in the sheet,
    continue; stop values (fallback);
  - `inlineValues` against a small test kernel (an ipykernel subclass
    implementing section 4), until quiri's kernel is available;
  - in a phone viewport (390×844, touch events, mobile layout on), with
    screenshots of the phone layout;
  - at desktop size (1280×800): no Debug button of ours, JupyterLab's own
    debugger untouched; values beside lines for a kernel that offers them
    without a session, and none for one that needs a session or whose
    language isn't in `valueLanguages`; widening the window during a session stops ours
    and keeps its breakpoints.
- **JupyterLite:**
  - with JupyterLite 0.9 and the Pyodide kernel: Debug stays hidden;
  - xeus-python in the browser: when a site can be built (section 8).

## Caller frames

When the paused frame is a function in another cell (after Into), the
front end marks the line of each calling frame's cell, dimmed, and asks
`inlineValues` for that cell with that frame's `frameId`, so the cell
keeps its values so far. Kernels need nothing new for this: `stackTrace`
with the caller frames' `source.path` (the cell's path) and `line`, and
`inlineValues` answering for any frame of the stack.

## How was this computed? (`derivation`)

A kernel can explain how a value was worked out (issue #24). The front end
offers it only when the kernel's `kernel_info_reply` has
`"derivation": true` (or `"derivation"` in `supported_features`): a **How
was this computed?** link in the type popup (a tap on a name while reading,
a long press while editing). The answer opens in the Variables drawer's
**How** tab.

**Request.** A `debug_request` with `command: "derivation"`, answered
**without a debug session** (no `initialize` or `attach`), like
`inlineValues` without a session. Arguments, one of:

```json
{ "cellId": "<cell id>", "code": "<cell source>", "line": 2, "column": 7 }
{ "source": { "path": "<cell path, as for breakpoints>" }, "line": 2, "column": 7 }
{ "name": "fast" }
{ "node": "s:3" }
```

`line` and `column` count from 1; `column` is the character under the
finger (the kernel uses the name there, or else the value the line
defines). The front end sends the first form; `cellId` is extra
information. `node` asks for the children of a node from an earlier reply.

**Reply body.**

```json
{
  "root": { "id": "v:fast", "label": "fast", "value": "10", "kind": "value",
            "code": "fast := speed ball * 2", "expandable": true,
            "source": { "cellId": "...", "line": 1 } },
  "nodes": [
    { "id": "s:0", "label": "speed ball", "value": "5", "kind": "step", "expandable": true }
  ]
}
```

- `nodes`: the children of the node asked about (of `root` for a new
  question).
- `expandable: true`: the client may send `{ "node": id }` for its
  children, fetched when the person opens it.
- `kind`: `value`, `function`, `input` (read from outside, where the story
  starts), `step` (part of a computation), `call` (the inside of a call) or
  `note` (a remark).
- `label`, `value`: display text (the kernel shortens values). `code`:
  optional. `source`: optional, `cellId` or `path`, and `line`; a tap on the
  node scrolls there and marks the line.
- Node ids stay valid until the next question without `node`.
- On failure, `success: false` and a `message`, shown to the person.

How a kernel builds the tree is up to it: quiri works pure definitions out
again with their steps traced. A Python kernel can answer with a value's
defining line and the names that line uses, with their current values,
without running anything again (the test kernel in
`ui-tests/kernels/inline_kernel.py` does this).

Other extensions can ask too: the command `mobile-debugger:how-computed`
with `cellId`, `line` and `column`; it is enabled when the notebook's
kernel announces `derivation`.
