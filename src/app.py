import logging
import traceback
import shutil
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import http_exception_handler
from starlette.exceptions import HTTPException
from fastapi.responses import JSONResponse
from fastapi.concurrency import asynccontextmanager

from models import VERSION

from utils.database import Database
from utils.health import health as function_health
from utils.logger import LoggerBase as lg
from utils.eta import ETA
from utils.queue import Queue

from routes.task import task_router
from routes.path import path_router
from routes.settings import settings_router, SettingsManager
from routes.plan import plan_router


class IgnoreHealthFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # msg = record.getMessage()

        # if "/plan/status" in msg and "POST" in msg:
        #    return True

        return False


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize Components
    print("[1/6] Initializing Logger...")
    lg.init()
    logger = logging.getLogger("uvicorn.access")
    logger.addFilter(IgnoreHealthFilter())
    print("[2/6] Initializing Database...")
    Database.init()
    print("[3/6] Loading Configuration...")
    await SettingsManager.init()
    print("[4/6] Checking function availability...")
    await function_health.refresh_all(SettingsManager._translator)
    print("[5/6] Training ETA Model...")
    ETA.init()

    # Create a task queue for processing tasks
    print("[6/6] Initializing Task Queue...")
    app.state.queue = Queue()
    lg.info(
        "All components initialized successfully. Server is ready to accept requests.\n"
    )

    yield
    print("Shutting down server...")
    # Cancel the task queue and wait for it to finish
    print("[1/3] Waiting the task loop to exist...")
    await app.state.queue.cancel("system")
    await function_health.close()
    print("[2/3] Saving configuration...")
    await SettingsManager.close()
    print("[3/3] Closing database...")
    Database.close()
    shutil.rmtree(Path(__file__).parent / "cache" / "temp", ignore_errors=True)
    lg.debug("Server shutdown complete.\n\n\n")


app = FastAPI(
    lifespan=lifespan,
    version=VERSION,
    title="SVTAV1 API",
    description="SVTAV1 API Server",
    root_path="/api",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def logged_http_exception_handler(request: Request, exc: HTTPException):
    lg.error(f"HTTP {exc.status_code}: {exc.detail}")
    return await http_exception_handler(request, exc)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: Exception):
    try:
        lg.exception(f"Validation Error: {exc}")
    except Exception:
        traceback.print_exc()
    return JSONResponse(
        status_code=422,
        content={
            "code": "VALIDATION_ERROR",
            "detail": str(exc),
        },
    )


@app.exception_handler(Exception)
async def all_exception_handler(request: Request, exc: Exception):
    try:
        lg.exception(exc)
    except Exception:
        traceback.print_exc()
    return JSONResponse(
        status_code=500,
        content={
            "code": "INTERNAL_ERROR",
            "detail": str(exc),
        },
    )


app.include_router(path_router)
app.include_router(task_router)
app.include_router(settings_router)
app.include_router(plan_router)


@app.get("/health")
async def health():
    return {"status": "ok", "functions": function_health.status}


@app.post("/health/recheck", status_code=204)
async def recheck_health():
    await function_health.refresh_all(SettingsManager._translator)
