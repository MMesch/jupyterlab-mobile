"""A test kernel: ipykernel plus the inlineValues request (DEBUGGER.md,
section 4), so the frontend can be tested before a real kernel ships it.

Values are taken after each run from the namespace (names bound per line,
found with ast), so a line's value is the name's value at the end of the
run. Lines with several statements get several entries. At stops it
announces atStop: false, so the frontend uses its own fallback.

INLINE_WITHOUT_SESSION=1: also announce values without a debug session
(kernel_info supported_features "inline_values", issue #2), and answer
"derivation" (kernel_info "derivation": true, issue #24) the simple way a
Python kernel could: a value's node is its defining line, its children the
names that line uses, with their current values; nothing is re-run.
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
        # name -> where it was last defined: cell, line, the line's code, names it uses
        self._defs = {}
        self.shell.events.register("post_run_cell", self._record)

    @property
    def kernel_info(self):
        info = super().kernel_info
        if WITHOUT_SESSION:
            info["supported_features"] = info["supported_features"] + ["inline_values"]
            info["derivation"] = True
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
        lines = code.split("\n")
        for stmt in tree.body:
            names = _bound(stmt)
            value = getattr(stmt, "value", None)
            uses = sorted({n.id for n in ast.walk(value) if isinstance(n, ast.Name)} - set(names)) if value is not None else []
            for name in names:
                self._defs[name] = {"cellId": cell_id, "line": stmt.lineno,
                                    "code": lines[stmt.lineno - 1].strip(), "uses": uses}
        entry = {"executionCount": self.shell.execution_count - 1, "values": values, "code": code}
        if cell_id:
            self._values[cell_id] = entry
        self._values["code:" + code] = entry

    async def do_debug_request(self, msg):
        command = msg.get("command")
        if command == "inlineValues":
            return self._inline_values(msg)
        if command == "derivation" and WITHOUT_SESSION:
            return self._derivation(msg)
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

    def _node(self, name):
        ns = self.shell.user_ns
        d = self._defs.get(name)
        v = ns.get(name, None)
        text = repr(v) if name in ns else "?"
        node = {"id": "v:" + name, "label": name, "value": text[:80],
                "kind": "function" if callable(v) else ("value" if d else "input"),
                "expandable": bool(d and d["uses"])}
        if d:
            node["code"] = d["code"]
            node["source"] = {"cellId": d["cellId"], "line": d["line"]}
        return node

    def _derivation(self, msg):
        args = msg.get("arguments") or {}
        reply = {"type": "response", "request_seq": msg.get("seq"), "command": "derivation", "success": True}
        if args.get("node"):
            name = args["node"][2:]
            d = self._defs.get(name)
            reply["body"] = {"root": self._node(name), "nodes": [self._node(u) for u in (d["uses"] if d else [])]}
            return reply
        name = args.get("name")
        if not name and args.get("code") is not None:
            lines = args["code"].split("\n")
            line = lines[int(args.get("line", 1)) - 1] if 0 < int(args.get("line", 1)) <= len(lines) else ""
            col = int(args.get("column") or 0)
            if col:
                # the name under the finger
                import re
                for m in re.finditer(r"[A-Za-z_]\w*", line):
                    if m.start() < col <= m.end() + 1:
                        name = m.group(0)
                        break
            if not name:
                try:
                    stmt = ast.parse(line.strip()).body[0]
                    name = (_bound(stmt) or [None])[0]
                except (SyntaxError, IndexError):
                    name = None
        if not name or name not in self._defs and name not in self.shell.user_ns:
            reply["success"] = False
            reply["message"] = "No value there"
            return reply
        d = self._defs.get(name)
        reply["body"] = {"root": self._node(name), "nodes": [self._node(u) for u in (d["uses"] if d else [])]}
        return reply


if __name__ == "__main__":
    IPKernelApp.launch_instance(kernel_class=InlineValuesKernel)
