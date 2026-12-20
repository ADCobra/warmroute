"""Prints what infra/deploy.sh must deploy, one line per cell: id|region|standby or -|cities|parameters."""
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
name = sys.argv[1]
only = sys.argv[2] if len(sys.argv) > 2 else ""
environments = json.loads((here / "environments.json").read_text())
if name not in environments:
    sys.exit(f"Unknown environment {name}. Choose one of: {', '.join(environments)}")
env = environments[name]
cells = env["cells"] if isinstance(env["cells"], list) else json.loads((here / env["cells"]).read_text())
if only and only not in [c["id"] for c in cells]:
    sys.exit(f"Unknown cell {only} in {name}")
for c in cells:
    if only and c["id"] != only:
        continue
    standby = c.get("standbyRegion", "-") if env["standby"] else "-"
    parameters = " ".join(f"{k}={v}" for k, v in env["parameters"].items())
    print("|".join([c["id"], c["region"], standby, ",".join(c["tenants"]), "edge" if env["edge"] else "-", parameters]))
