"""Desktop-owned entry point. No console window or user-managed daemon required."""
import argparse
import json
import os
from pathlib import Path
import sys
import threading
import time


def load_profile(directory: Path):
    profile = directory / "local-profile.json"
    if profile.is_file():
        for name, value in json.loads(profile.read_text(encoding="utf-8-sig")).items():
            if not os.environ.get(name):
                os.environ[name] = str(value)


def watch_control(stream):
    # EOF also handles a desktop crash; only the owning desktop holds the writer.
    for line in stream:
        if line.strip() == "stop":
            break
    os._exit(0)


def watch_windows_control(handle):
    # Poll before reading: blocking pipe reads (including Win32 ReadFile) can
    # stall numerical DLL initialization on Windows. EOF still cancels startup.
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.ReadFile.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID]
    kernel.ReadFile.restype = wintypes.BOOL
    kernel.PeekNamedPipe.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, wintypes.LPVOID, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID]
    kernel.PeekNamedPipe.restype = wintypes.BOOL
    buffer = ctypes.create_string_buffer(64)
    count = wintypes.DWORD()
    pending = b""
    available = wintypes.DWORD()
    while kernel.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
        if not available.value:
            time.sleep(0.1)
            continue
        if not kernel.ReadFile(handle, buffer, min(len(buffer), available.value), ctypes.byref(count), None) or not count.value:
            break
        pending += buffer.raw[:count.value]
        lines = pending.split(b"\n")
        pending = lines.pop()
        if any(line.strip() == b"stop" for line in lines):
            break
    os._exit(0)


def initialize_runtime():
    # SDK/DLL initialization belongs on the main thread; weights remain lazy.
    import numpy
    import soundfile
    import qwen_asr
    if os.environ.get("MEETILY_DIARIZATION_ENGINE") == "pyannote" or os.environ.get("PYANNOTE_MODEL_PATH"):
        import pyannote.audio


def wait_for_parent(parent_pid: int):
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.WaitForSingleObject.restype = wintypes.DWORD
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.restype = wintypes.BOOL
        handle = kernel.OpenProcess(0x00100000, False, parent_pid)  # SYNCHRONIZE
        if not handle:
            error = ctypes.get_last_error()
            if error == 87:  # The parent already exited.
                return
            raise OSError(error, "Cannot monitor desktop process")
        try:
            if kernel.WaitForSingleObject(handle, 0xFFFFFFFF) != 0:
                raise OSError(ctypes.get_last_error(), "Desktop process wait failed")
        finally:
            kernel.CloseHandle(handle)
    else:
        while True:
            try:
                os.kill(parent_pid, 0)
            except ProcessLookupError:
                return
            time.sleep(0.25)


def watch_parent(parent_pid: int):
    try:
        wait_for_parent(parent_pid)
    finally:
        # The server is owned by this desktop session, including GPU allocations.
        os._exit(0)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--parent-pid", type=int, required=True)
    args = parser.parse_args()
    if args.parent_pid <= 0 or args.parent_pid == os.getpid():
        parser.error("--parent-pid must identify the owning desktop")
    directory = Path(__file__).resolve().parent
    load_profile(directory)
    os.environ["MEETILY_DESKTOP_MANAGED"] = "1"
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["PYANNOTE_METRICS_ENABLED"] = "0"
    # Isolated Python ignores PYTHONPATH; explicitly import only our service folder.
    sys.path.insert(0, str(directory))
    threading.Thread(target=watch_parent, args=(args.parent_pid,), daemon=True).start()
    if sys.platform == "win32":
        import msvcrt
        threading.Thread(target=watch_windows_control, args=(msvcrt.get_osfhandle(sys.stdin.fileno()),), daemon=True).start()
    else:
        threading.Thread(target=watch_control, args=(sys.stdin,), daemon=True).start()
    # Both exit monitors run during SDK initialization, including startup timeout
    # or cancellation while the owning desktop is still alive.
    initialize_runtime()
    import uvicorn
    uvicorn.run("service:app", host="127.0.0.1", port=8765, access_log=False)


if __name__ == "__main__":
    main()
