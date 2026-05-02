"""Entry point — run with: python main.py [--port 7842]"""

import argparse
import sys

import uvicorn

from atomos_backend.server import app

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Atomos MSI Python backend")
    parser.add_argument("--port", type=int, default=7842)
    parser.add_argument("--host", type=str, default="127.0.0.1")
    args = parser.parse_args()

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level="warning",   # keep stdout clean; Electron reads ATOMOS_PYTHON_READY
        access_log=False,
    )
