"""Run the bundled server with existing local models only; never install/download.

For bounded desktop acceptance, not the product startup path. The installed
environment and model files are read-only. Missing cache is an explicit error.
"""
import os
from pathlib import Path
import runpy
import socket

# Block non-loopback connections even if a dependency attempts a version check.
_connect = socket.socket.connect
def local_connect(sock, address):
    if isinstance(address, tuple) and address[0] not in ("127.0.0.1", "::1", "localhost"):
        raise RuntimeError("Cached ASR test forbids remote network access")
    return _connect(sock, address)
socket.socket.connect = local_connect

import funasr.download.download_model_from_hub as downloads

cache = Path(os.environ.get("SPARKCUE_TEST_MODEL_CACHE", str(Path.home() / ".cache/modelscope/models")))
def cached_directory(model, model_revision=None, **_kwargs):
    direct = Path(model)
    directory = direct if direct.is_dir() else cache / model.replace("/", "--") / "snapshots" / (model_revision or "master")
    if not (directory / "configuration.json").is_file():
        raise RuntimeError(f"Required cached model is absent: {directory}; no download attempted")
    return str(directory.resolve())

downloads.get_or_download_model_dir = cached_directory
downloads.get_or_download_model_dir_hf = cached_directory
runpy.run_path(str(Path(__file__).with_name("funasr-server.py")), run_name="__main__")
