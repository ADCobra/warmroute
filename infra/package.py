"""Create an upload for AWS CloudShell from the compiled backend only."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

here = Path(__file__).resolve().parent
root = here.parent
bundle = root / "backend" / "dist-lambda" / "handler.js"
sources = list((root / "backend" / "src").glob("*.ts")) + list((root / "shared").rglob("*.ts"))
if not bundle.is_file() or any(s.stat().st_mtime > bundle.stat().st_mtime for s in sources):
    raise SystemExit("Run npm test and npm run bundle in backend/ before packaging")

files = [bundle, here / "template.yaml", here / "deploy.sh",
                    root / "backend" / "scripts" / "seed.mjs",
                    root / "backend" / "scripts" / "race-test.mjs"]
archive = here / "warmroute-cloudshell.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as z:
    for path in files:
        z.writestr(path.relative_to(root).as_posix(), path.read_bytes().replace(b"\r\n", b"\n"))
with ZipFile(archive) as z:
    assert z.testzip() is None
    print("Verified", archive, z.namelist())
