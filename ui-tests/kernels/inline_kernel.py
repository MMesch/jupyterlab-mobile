"""A test kernel: ipykernel plus the inlineValues request (DEBUGGER.md,
section 4), so the frontend can be tested before a real kernel ships it.

Values are taken after each run from the namespace (names bound per line,
found with ast), so a line's value is the name's value at the end of the
run. Lines with several statements get several entries. At stops it
announces atStop: false, so the frontend uses its own fallback.

INLINE_WITHOUT_SESSION=1: also announce values without a debug session
(kernel_info supported_features "inline_values", issue #2).
"""
import ast
import os

from ipykernel.ipkernel import IPythonKernel
from ipykernel.kernelapp import IPKernelApp

WITHOUT_SESSION = os.environ.get("INLINE_WITHOUT_SESSION") == "1"
OPTIONS = {"afterRun": True, "atStop": False}


def _targets(node):
    if isinstance(node, ast.Name):
        return [node.id]
    if isinstance(node, (ast.Tuple, ast.List)):
        return [n for e in node.elts for n in _targets(e)]
    if isinstance(node, ast.Starred):
        return _targets(node.value)
    return []


def _bound(stmt):
    if isinstance(stmt, ast.Assign):
        return [n for t in stmt.targets for n in _targets(t)]
    if isinstance(stmt, (ast.AnnAssign, ast.AugAssign)):
        return _targets(stmt.target)
    return []


class InlineValuesKernel(IPythonKernel):
    implementation = "ipython-inline-test"

    def __init__(self, **kw):
        super().__init__(**kw)
        self._values = {}
        self.shell.events.register("post_run_cell", self._record)

    @property
    def kernel_info(self):
        info = super().kernel_info
        if WITHOUT_SESSION:
            info["supported_features"] = info["supported_features"] + ["inline_values"]
        return info

    def _record(self, result):
        info = result.info
        cell_id = getattr(info, "cell_id", None)
        code = info.raw_cell or ""
        try:
            tree = ast.parse(code)
        except SyntaxError:
            return
        ns = self.shell.user_ns
        values = []
        for stmt in tree.body:
            for name in _bound(stmt):
                if name in ns:
                    v = ns[name]
                    full = repr(v)
                    values.append({
                        "line": stmt.lineno,
                        "endLine": getattr(stmt, "end_lineno", stmt.lineno),
                        "name": name,
                        "text": "",
                        "fullText": full,
                        "type": type(v).__name__,
                    })
        entry = {"executionCount": self.shell.execution_count - 1, "values": values, "code": code}
        if cell_id:
            self._values[cell_id] = entry
        self._values["code:" + code] = entry

    async def do_debug_request(self, msg):
        command = msg.get("command")
        if command == "inlineValues":
            return self._inline_values(msg)
        reply = await super().do_debug_request(msg)
        if command in ("initialize", "debugInfo") and reply and reply.get("success"):
            reply.setdefault("body", {})
            if reply["body"] is None:
                reply["body"] = {}
            reply["body"]["supportsInlineValues"] = True
            reply["body"]["inlineValuesOptions"] = OPTIONS
        return reply

    def _inline_values(self, msg):
        args = msg.get("arguments") or {}
        entry = self._values.get(args.get("cellId")) or self._values.get("code:" + (args.get("code") or ""))
        reply = {"type": "response", "request_seq": msg.get("seq"), "command": "inlineValues", "success": True}
        if not entry:
            reply["body"] = {"values": []}
            return reply
        n = int(args.get("maxTextLength") or 40)
        out = []
        for v in entry["values"]:
            # The value alone (DEBUGGER.md 4.3); the client names it when a
            # line has several.
            text = v["fullText"].replace("\n", " ")
            if len(text) > n:
                text = text[: n - 1] + "…"
            out.append({**v, "text": text})
        reply["body"] = {"cellId": args.get("cellId"), "executionCount": entry["executionCount"], "values": out}
        return reply


if __name__ == "__main__":
    IPKernelApp.launch_instance(kernel_class=InlineValuesKernel)
