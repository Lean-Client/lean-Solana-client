#!/usr/bin/env python3
"""Reproduce interrupted HTTP reads with a loopback-only response.

Run from the repository root with build/leanc, Python 3 and strace.
The fixture never opens an identity or contacts an external node.
"""
import socket
import subprocess
import tempfile
import time
from pathlib import Path

SOURCE = """import RunBlock

def main : IO Unit := do
  let args ← RunProgram.args
  let (ip, port) := RunBlock.parseAddr (RunProgram.part args 1)
  let data ← RunBlock.httpGet ip port "/test"
  IO.println s!"{data.size}"
"""

def check(binary, label, when, expected):
    header = b"HTTP/1.0 200 OK\r\nContent-Length: 100000\r\n\r\n"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        sock.listen()
        sock.settimeout(5)
        cmd = [str(binary), f"127.0.0.1:{sock.getsockname()[1]}"]
        if when:
            cmd = ["strace", "-qq", "-o", "/dev/null", "-e", "trace=read",
                   "-e", f"inject=read:error=EINTR:when={when}", *cmd]
        with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
            conn, _ = sock.accept()
            with conn:
                conn.settimeout(5)
                conn.recv(4096)
                try:
                    # A 64 KiB client buffer forces a second read for the body.
                    conn.sendall(header + b"X" * 100000)
                except (ConnectionResetError, BrokenPipeError):
                    pass
            start = time.monotonic()
            result = proc.communicate(timeout=10)[0].strip()
            elapsed = time.monotonic() - start
            valid = proc.returncode == 0 and result == str(expected).encode()
            if when == "1+1":
                valid &= 4.5 <= elapsed < 8
    print("ok" if valid else "FAIL", label, flush=True)
    return valid

def main():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        source, binary = path / "Get.lean", path / "get"
        source.write_text(SOURCE)
        subprocess.run(["build/leanc", "--whole", "--proven", "", "--kernel", "",
                        "-I", "rt", "-I", "lib", "-I", "client", "-o", binary, source],
                       check=True)
        ok = check(binary, "uninterrupted response", "", 100000)
        ok &= check(binary, "first read interrupted", "1", 100000)
        ok &= check(binary, "partial body interrupted", "2", 100000)
        ok &= check(binary, "interruptions stop at the receive timeout", "1+1", 0)
        return 0 if ok else 1

if __name__ == "__main__":
    raise SystemExit(main())
