"""Runs one Jupyter kernel for Nexum, in the Python that launched this script.

One JSON object per line. Nexum writes {"op": "execute", "code": ...} and {"op": "interrupt"}
to stdin; this writes {"type": ...} lines to stdout. Closing stdin shuts the kernel down, so it
never outlives Nexum; when the kernel dies this process ends, which is how Nexum knows.
Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
"""

import sys

# Run with -c, Python looks in the notebook's folder first: a `queue.py` there must not be ours.
sys.path[:] = [p for p in sys.path if p]

import json
import os
import queue
import threading
import time

# The lines own the real stdout; whatever else writes there (imports, C code) goes to stderr.
_lines = os.fdopen(os.dup(1), "wb", buffering=0)
os.dup2(2, 1)
sys.stdout = sys.stderr
_lock = threading.Lock()

# What one cell may put out before the rest is dropped; more could not be saved anyway.
MAX_OUTPUT = 4 * 1024 * 1024
OUTPUTS = {
    "stream",
    "display_data",
    "execute_result",
    "update_display_data",
    "clear_output",
    "error",
}


def send(line):
    data = (json.dumps(line) + "\n").encode("utf-8")
    with _lock:
        while data:
            data = data[_lines.write(data) :]


def managed():
    """PEP 668: pip refuses to install into this Python outside a virtual environment."""
    import sysconfig

    if sys.prefix != sys.base_prefix:
        return False
    return os.path.isfile(os.path.join(sysconfig.get_path("stdlib"), "EXTERNALLY-MANAGED"))


try:
    import ipykernel  # noqa: F401
    from jupyter_client.kernelspec import KernelSpec
    from jupyter_client.manager import KernelManager
except ImportError:
    send({"type": "missing", "managed": managed()})
    sys.exit(0)


class Forward:
    """Passes a cell's outputs on, up to MAX_OUTPUT."""

    def __init__(self):
        self.size = 0

    def __call__(self, msg):
        kind = msg["header"]["msg_type"]
        if kind not in OUTPUTS:
            return
        content = msg["content"]
        if kind == "clear_output":
            self.size = 0
        else:
            self.size += len(json.dumps(content))
        # An error is short and says why the cell stopped: it always goes through.
        if self.size <= MAX_OUTPUT or kind == "error":
            send({"type": "output", "kind": kind, "content": content})


def run_cells(client, codes):
    while True:
        code = codes.get()
        # Without stdin, input() raises a clear error instead of waiting forever.
        reply = client.execute_interactive(code, allow_stdin=False, output_hook=Forward())
        content = reply["content"]
        send(
            {
                "type": "done",
                "status": content.get("status") or "error",
                "count": content.get("execution_count"),
            }
        )


def exit_with(manager):
    while manager.is_alive():
        time.sleep(0.5)
    # Ends even if the cleanup fails (jupyter_client before 6.1.5 has none).
    try:
        manager.cleanup_resources()
    finally:
        os._exit(1)


def main():
    manager = KernelManager()
    # The user's own "python3" kernel may be another Python: run this one.
    manager._kernel_spec = KernelSpec(
        argv=[sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
        display_name="Python",
        language="python",
    )
    manager.start_kernel()
    client = manager.client()
    client.start_channels()
    try:
        client.wait_for_ready(timeout=60)
    except RuntimeError:
        manager.shutdown_kernel(now=True)
        sys.exit(1)

    codes = queue.Queue()
    threading.Thread(target=run_cells, args=(client, codes), daemon=True).start()
    threading.Thread(target=exit_with, args=(manager,), daemon=True).start()
    send({"type": "ready"})

    for line in sys.stdin.buffer:
        command = json.loads(line)
        if command["op"] == "execute":
            codes.put(command["code"])
        elif command["op"] == "interrupt":
            manager.interrupt_kernel()
    manager.shutdown_kernel(now=True)
    os._exit(0)


main()
