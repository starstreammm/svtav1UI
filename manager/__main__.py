import argparse

import uvicorn

from .app import app
from .logs import manager_logs

parser = argparse.ArgumentParser(description="SVT-AV1 Manager")
parser.add_argument(
    "--test",
    action="store_true",
    help="Show disposable sample data without running jobs (requires no existing queue database)",
)
app.state.debug = parser.parse_args().test
with manager_logs(persistent=not app.state.debug):
    uvicorn.run(app, host="127.0.0.1", port=38888, log_config=None, access_log=False)
