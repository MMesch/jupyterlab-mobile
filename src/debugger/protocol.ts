/**
 * Jupyter Debug Protocol types used by the mobile debugger: the Debug
 * Adapter Protocol (DAP) messages carried in debug_request / debug_reply /
 * debug_event, the Jupyter additions (debugInfo, dumpCell,
 * richInspectVariables) and the optional inlineValues request
 * (DEBUGGER.md, section 4). No imports: usable in Node tests.
 */

export interface IRequest {
  type: "request";
  seq: number;
  command: string;
  arguments?: any;
}

export interface IResponse<B = any> {
  type?: "response";
  request_seq?: number;
  success: boolean;
  command?: string;
  message?: string;
  body?: B;
}

export interface IEvent<B = any> {
  type?: "event";
  seq?: number;
  event: string;
  body?: B;
}

export interface ISource {
  path?: string;
  name?: string;
  sourceReference?: number;
}

export interface IStackFrame {
  id: number;
  name: string;
  line: number;
  column: number;
  source?: ISource;
}

export interface IScope {
  name: string;
  variablesReference: number;
  expensive?: boolean;
  presentationHint?: string;
}

export interface IVariable {
  name: string;
  value: string;
  type?: string;
  evaluateName?: string;
  variablesReference: number;
  namedVariables?: number;
  indexedVariables?: number;
}

export interface IInlineValuesOptions {
  afterRun?: boolean;
  atStop?: boolean;
}

/** Capabilities from `initialize` (DAP) plus inlineValues (section 4.1). */
export type StepKind = "next" | "stepIn" | "stepOut";

/** The steps a kernel offers (all, unless it lists them). */
export function supportedSteps(caps: ICapabilities | undefined): Set<StepKind> {
  const all: StepKind[] = ["next", "stepIn", "stepOut"];
  const listed = Array.isArray(caps?.supportedSteps)
    ? caps!.supportedSteps.filter((k) => all.includes(k))
    : all;
  return new Set<StepKind>(listed.length ? ["next", ...listed] : all);
}

export interface ICapabilities {
  supportsInlineValues?: boolean;
  inlineValuesOptions?: IInlineValuesOptions;
  supportsDelayedStackTraceLoading?: boolean;
  /**
   * The steps the kernel has, of `next`, `stepIn`, `stepOut` (an extension,
   * DEBUGGER.md section 4). Missing: all three. A kernel that steps by
   * whole items with no calls to go into (quiri) can say `["next"]`.
   */
  supportedSteps?: StepKind[];
  exceptionBreakpointFilters?: {
    filter: string;
    label: string;
    default?: boolean;
  }[];
  [key: string]: unknown;
}

export interface IDebugInfo {
  isStarted: boolean;
  hashMethod?: string;
  hashSeed?: number;
  tmpFilePrefix?: string;
  tmpFileSuffix?: string;
  breakpoints?: { source: string; breakpoints: { line: number }[] }[];
  stoppedThreads?: number[];
  richRendering?: boolean;
  exceptionPaths?: string[];
  copyToGlobals?: boolean;
  supportsInlineValues?: boolean;
  inlineValuesOptions?: IInlineValuesOptions;
}

/** One entry of an inlineValues reply (section 4.3). */
export interface IInlineValue {
  line: number;
  endLine?: number;
  text: string;
  fullText: string;
  type: string;
  name?: string;
  count?: number;
  variablesReference?: number;
}

export interface IInlineValuesArguments {
  cellId?: string;
  code?: string;
  source?: ISource;
  frameId?: number;
  maxTextLength?: number;
  maxFullTextLength?: number;
}

export interface IInlineValuesBody {
  cellId?: string;
  executionCount?: number;
  values: IInlineValue[];
}

/** What a kernel_info_reply says about debugging, inline values and
 * derivations ("How was this computed?", `derivation: true`). */
export function kernelSupport(info: any): IKernelSupport {
  const features: unknown[] = Array.isArray(info?.supported_features)
    ? info.supported_features
    : [];
  return {
    debugger: info?.debugger === true || features.includes("debugger"),
    inlineValues:
      info?.inline_values === true || features.includes("inline_values"),
    derivation: info?.derivation === true || features.includes("derivation"),
  };
}

export interface IKernelSupport {
  debugger: boolean;
  inlineValues: boolean;
  derivation: boolean;
}

/**
 * "How was this computed?" (issue #24): the `derivation` debug request,
 * answered without a debug session. One of: a place in a cell (`source` or
 * `code`, with `line` and `column` from 1), a `name`, or a `node` from an
 * earlier reply (its children).
 */
export interface IDerivationArguments {
  source?: { path: string };
  code?: string;
  cellId?: string;
  line?: number;
  column?: number;
  name?: string;
  node?: string;
}

export type DerivationKind =
  "value" | "function" | "input" | "step" | "call" | "note";

export interface IDerivationNode {
  id: string;
  label: string;
  value?: string;
  kind?: DerivationKind;
  code?: string;
  expandable?: boolean;
  source?: { path?: string; cellId?: string; line?: number };
}

export interface IDerivationBody {
  root: IDerivationNode;
  /** The children of the node asked about (of `root` for a new question). */
  nodes: IDerivationNode[];
}
