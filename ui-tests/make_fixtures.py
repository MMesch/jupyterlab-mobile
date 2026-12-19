"""(Re)create clean test fixtures: python3 make_fixtures.py"""
import json, os
import nbformat as nbf

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
KS = {"name": "python3", "display_name": "Python 3 (ipykernel)", "language": "python"}
c, m = nbf.v4.new_code_cell, nbf.v4.new_markdown_cell


def save(name, cells):
    nb = nbf.v4.new_notebook()
    nb.metadata["kernelspec"] = KS
    nb.cells = cells
    nbf.write(nb, os.path.join(HERE, name))


save("demo.ipynb", [
    m("# Sales analysis\nA quick look at monthly figures."),
    c("import math\nvalues = [round(100*math.sin(i/3)+120, 1) for i in range(12)]\nprint(values)"),
    c("def summarize(xs):\n    return {'min': min(xs), 'max': max(xs), 'mean': sum(xs)/len(xs), 'a_rather_long_key_name_that_overflows': 'x'*80}\nsummarize(values)"),
    m("## Notes\nSome more text here."),
    c("for i in range(5):\n    print(i, i**2)"),
])

cells = [m("# Autorun test\nScroll down: cells run in order.")]
cells.append(c("import time\nlog = []\nlog.append(1); print('cell 1')"))
for i in range(2, 9):
    cells.append(m(f"## Section {i}\n" + "Some explanatory text that takes up room on a phone screen. " * 4))
    src = f"log.append({i}); print('cell {i}', log)"
    if i == 4:
        src = "time.sleep(1.5)\n" + src
    cells.append(c(src))
cells += [m("## Error ahead"), c("log.append(9)\nraise ValueError('boom')"),
          m("## After the error"), c("log.append(10); print('should not autorun')")]
save("autorun.ipynb", cells)

with open(os.path.join(HERE, "script.py"), "w") as f:
    f.write('print("hello")\n')
os.makedirs(os.path.join(HERE, "data"), exist_ok=True)
with open(os.path.join(HERE, "data", "x.csv"), "w") as f:
    f.write("a,b\n1,2\n")
print("fixtures written to", HERE)
