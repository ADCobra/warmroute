"""Writes template.demo.yaml: template.yaml without sign-in on the routes, for AuthMode=demo.

SAM needs a fixed DefaultAuthorizer, so template.yaml always asks for sign-in and only the demo takes it out.
--no-canary also removes the gradual rollout, for a new AWS account that cannot use CodeDeploy yet.
"""
import re
import sys
from pathlib import Path

here = Path(__file__).parent
text = (here / "template.yaml").read_text()
default = [line for line in text.splitlines(True) if line.strip().startswith("DefaultAuthorizer:")]
if len(default) != 1:
    raise SystemExit("template.yaml should have exactly one DefaultAuthorizer")
text = text.replace(default[0], "").replace(", Auth: {Authorizer: NONE}", "")
if "--no-canary" in sys.argv:
    text, found = re.subn(r"      DeploymentPreference:\n(?:        .*\n)+", "", text)
    if found != 1:
        raise SystemExit("template.yaml should have exactly one DeploymentPreference")
(here / "template.demo.yaml").write_text(text)
