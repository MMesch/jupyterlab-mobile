import { Kernel, KernelMessage } from "@jupyterlab/services";

import { IEvent, IResponse } from "./protocol";
import { ITransport } from "./session";

/**
 * The debug session's transport: DAP requests as debug_request on the
 * control channel, events from debug_event on IOPub. Listens to IOPub only
 * while someone subscribed (the session, while started).
 */
export class KernelTransport implements ITransport {
  private _seq = 0;
  private _listeners = new Set<(e: IEvent) => void>();

  constructor(readonly kernel: Kernel.IKernelConnection) {}

  request(command: string, args: any, timeoutMs: number): Promise<IResponse> {
    const kernel = this.kernel;
    if (kernel.isDisposed) {
      return Promise.reject(new Error("kernel disposed"));
    }
    const content = {
      type: "request",
      seq: ++this._seq,
      command,
      arguments: args,
    } as KernelMessage.IDebugRequestMsg["content"];
    const future = kernel.requestDebug(content, true);
    let timer = 0;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => {
        reject(new Error(`${command}: no answer after ${timeoutMs} ms`));
        try {
          future.dispose();
        } catch {
          // ignore
        }
      }, timeoutMs);
    });
    return Promise.race([
      future.done.then((reply) => reply.content as unknown as IResponse),
      timeout,
    ]).finally(() => window.clearTimeout(timer));
  }

  onEvent(listener: (e: IEvent) => void): () => void {
    if (!this._listeners.size) {
      this.kernel.iopubMessage.connect(this._onIOPub, this);
    }
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
      if (!this._listeners.size && !this.kernel.isDisposed) {
        this.kernel.iopubMessage.disconnect(this._onIOPub, this);
      }
    };
  }

  private _onIOPub(_: unknown, msg: KernelMessage.IIOPubMessage): void {
    if (msg.header.msg_type !== "debug_event") {
      return;
    }
    const event = msg.content as unknown as IEvent;
    for (const l of [...this._listeners]) {
      l(event);
    }
  }
}
