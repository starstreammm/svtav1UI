import argparse
import os
import signal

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
app.state.server = uvicorn.Server(
    uvicorn.Config(app, host="127.0.0.1", port=38888, log_config=None, access_log=False)
)
with manager_logs(persistent=not app.state.debug):
    try:
        app.state.server.run()
    except KeyboardInterrupt:
        raise SystemExit(0) from None
    if not app.state.server.started:
        # Preserve uvicorn.run's nonzero exit on lifespan startup failure.
        raise SystemExit(3)

# Only the image's manager program opts in, after Uvicorn and logging have stopped.
if (
    app.state.safe_closed
    and os.getenv("SVT_STOP_SUPERVISOR") == "1"
    and os.getenv("SUPERVISOR_PROCESS_NAME") == "manager"
):
    os.kill(os.getppid(), signal.SIGTERM)
