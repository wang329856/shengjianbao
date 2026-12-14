import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

spec = importlib.util.spec_from_file_location("desktop_service", Path(__file__).with_name("desktop_service.py"))
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)


def test_profile_preserves_explicit_overrides(tmp_path, monkeypatch):
    (tmp_path / "local-profile.json").write_text(json.dumps({"MEETILY_DEVICE": "cuda:0", "MEETILY_PRECISION": "bf16"}), encoding="utf-8")
    monkeypatch.setenv("MEETILY_DEVICE", "cpu")
    monkeypatch.delenv("MEETILY_PRECISION", raising=False)
    desktop.load_profile(tmp_path)
    assert os.environ["MEETILY_DEVICE"] == "cpu"
    assert os.environ["MEETILY_PRECISION"] == "bf16"


@pytest.mark.parametrize("control", ["", "stop\n", "ignore\nstop\n"])
def test_control_eof_and_stop_release_process(control, monkeypatch):
    def exit_process(code):
        raise SystemExit(code)
    monkeypatch.setattr(desktop.os, "_exit", exit_process)
    with pytest.raises(SystemExit) as error:
        desktop.watch_control(io.StringIO(control))
    assert error.value.code == 0


def test_parent_exit_releases_process(monkeypatch):
    called = []
    monkeypatch.setattr(desktop, "wait_for_parent", lambda pid: called.append(pid))
    monkeypatch.setattr(desktop.os, "_exit", lambda code: (_ for _ in ()).throw(SystemExit(code)))
    with pytest.raises(SystemExit):
        desktop.watch_parent(123)
    assert called == [123]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows process-handle integration")
def test_windows_wait_tracks_real_parent_process():
    parent = subprocess.Popen([sys.executable, "-I", "-c", "import time; time.sleep(0.8)"])
    try:
        started = time.monotonic()
        desktop.wait_for_parent(parent.pid)
        assert time.monotonic() - started >= 0.3
        assert parent.wait(timeout=5) == 0
    finally:
        if parent.poll() is None:
            parent.terminate()
            parent.wait(timeout=5)


@pytest.mark.skipif(sys.platform != "win32", reason="Windows venv launcher and pipe integration")
@pytest.mark.parametrize("stop_mode", ["stop", "eof"])
def test_control_stops_real_worker_during_blocked_sdk_initialization(tmp_path, stop_mode):
    service_dir = Path(__file__).resolve().parent
    python = service_dir / ".venv/Scripts/python.exe"
    if not python.is_file():
        pytest.skip("Production venv is not installed")
    marker = tmp_path / "initializing.txt"
    program = """
import os,sys,time
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import desktop_service as desktop
marker=Path(sys.argv[2])
parent=sys.argv[3]
def blocked_runtime():
    marker.write_text(str(os.getpid()),encoding='ascii')
    time.sleep(600)
desktop.initialize_runtime=blocked_runtime
sys.argv=['desktop_service.py','--parent-pid',parent]
desktop.main()
"""
    with (tmp_path / "worker.log").open("wb") as output:
        process = subprocess.Popen([str(python), "-I", "-c", program, str(service_dir), str(marker), str(os.getpid())], stdin=subprocess.PIPE, stdout=output, stderr=output)
        try:
            deadline = time.monotonic() + 8
            worker_pid_text = ""
            while time.monotonic() < deadline:
                assert process.poll() is None
                if marker.is_file():
                    worker_pid_text = marker.read_text(encoding="ascii").strip()
                    if worker_pid_text.isdigit():
                        break
                time.sleep(0.05)
            assert worker_pid_text.isdigit(), "SDK initialization did not publish its worker PID"
            worker_pid = int(worker_pid_text)
            assert worker_pid != process.pid, "Expected the Windows venv launcher + worker path"
            if stop_mode == "stop":
                process.stdin.write(b"stop\n")
                process.stdin.flush()
            else:
                process.stdin.close()
            assert process.wait(timeout=5) == 0
        finally:
            if process.poll() is None:
                subprocess.run(["taskkill.exe", "/PID", str(process.pid), "/T", "/F"], capture_output=True, timeout=10)
                process.wait(timeout=5)
