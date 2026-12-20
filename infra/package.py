"""Create an upload for AWS CloudShell from the compiled backend only."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

here = Path(__file__).resolve().parent
root = here.parent
bundles = [root / "backend" / "dist-lambda" / f"{n}.js" for n in ("handler", "optimiser", "projector", "webhooks", "ws")]
sources = list((root / "backend" / "src").glob("*.ts")) + list((root / "shared").rglob("*.ts"))
if not all(b.is_file() for b in bundles) or any(s.stat().st_mtime > min(b.stat().st_mtime for b in bundles) for s in sources):
    raise SystemExit("Run npm test and npm run bundle in backend/ before packaging")

files = [*bundles, *(here / n for n in ("template.yaml", "edge.yaml", "web.yaml", "deploy.sh", "failover.sh", "plan.py", "open_demo.py", "cells.json", "environments.json")),
                    root / "backend" / "scripts" / "seed.mjs",
                    root / "backend" / "scripts" / "race-test.mjs"]
archive = here / "warmroute-cloudshell.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as z:
    for path in files:
        z.writestr(path.relative_to(root).as_posix(), path.read_bytes().replace(b"\r\n", b"\n"))
with ZipFile(archive) as z:
    assert z.testzip() is None
    print("Verified", archive, z.namelist())
