"""Offline replay CLI checks. Run with python3 tests/replay-cli.py after make."""

from pathlib import Path
from struct import pack
from subprocess import run
from tempfile import TemporaryDirectory


def marker(kind, data):
    return pack("<QHBHB", 0, 1, kind, len(data) + 1, 1) + data


def block(slot, bank, bad_signature=False):
    # Synthetic saved data shreds. Replay reads the contents of already saved
    # blocks, so this tests execution and signature checks, not shred ingestion.
    batches = [marker(1, pack("<Q", slot - 1) + bytes(32))]
    if bank is not None:
        batches.append(marker(0, bank + pack("<Q", 1797380937202617963) + bytes(4)))
    # One tick, or an entry with a single transaction whose signature is zero.
    entry = pack("<QQ32sQ", 1, 1, bytes(32), int(bad_signature))
    if bad_signature:
        entry += b"\x01" + bytes(64) + b"\x01\x00\x00\x01" + bytes(64) + b"\x00"
    batches.append(entry)
    result = bytes(104)
    for i, batch in enumerate(batches):
        header = bytes(64) + pack("<BQ I H I H B H", 0x90, slot, i, 1, 0, 1, 0x40, 88 + len(batch))
        result += (header + batch).ljust(1203, b"\0")
    return result


def check(args, status, message):
    p = run(["build/leansol", "replay", *args], capture_output=True, text=True, timeout=15)
    if p.returncode != status or message not in p.stdout + p.stderr:
        raise AssertionError((args, p.returncode, p.stdout, p.stderr))
    return [line for line in p.stdout.splitlines() if line.startswith("  bank hash  ")]


with TemporaryDirectory() as tmp:
    state = Path(tmp) / "state"
    snapshot = next(Path("tests/snapshots").glob("snapshot-1200-*.tar.zst"))
    run(["build/leansol", "snapshot", "--file", snapshot, "--workers", "1",
         "--nodes", "0.0.0.0:0", "--accounts", state], check=True, timeout=30)
    args = ["--state", state, "--blocks", tmp, "--signatures", "1"]
    strict = args + ["--require-match"]
    first = Path(tmp) / "1201.block"
    expected = bytes.fromhex("9497b963dcb42f928a3029cea2413c09a0f83243be6d52f9d3f40a09b967e9ba")
    first.write_bytes(block(1201, expected))
    check(strict, 0, "MATCH")
    check(strict + ["--workers", "1"], 0, "MATCH")

    different = bytes([expected[0] ^ 1]) + expected[1:]
    first.write_bytes(block(1201, different))
    (Path(tmp) / "1202.block").write_bytes(block(1202, different))
    stopped = check(strict + ["--count", "2"], 1, "slot 1201: computed bank hash differs")
    normal = check(args + ["--count", "2"], 0, "(differs)")
    followed = check(args + ["--count", "2", "--follow"], 0, "(differs)")
    if len(normal) != 2 or len(followed) != 2 or stopped != normal[:1] or stopped != followed[:1] or normal[1] == followed[1]:
        raise AssertionError((stopped, normal, followed))

    first.write_bytes(block(1201, None))
    check(strict, 1, "slot 1201: no bank hash")
    # The bank hash itself agrees, isolating the signature failure.
    bad_bank = bytes.fromhex("1da298f6fd8542587d15674a331240c3d1dd1ddc07cc8a7a8108eb3b70580f23")
    first.write_bytes(block(1201, bad_bank, bad_signature=True))
    check(args, 0, "MATCH")
    check(strict, 1, "slot 1201: transaction signature checks failed")
    for flags in (["--follow"], ["--live"], ["--signatures", "0"]):
        check(["--require-match", "--blocks", tmp, *flags], 1, "--require-match needs")
    check(["--live", "--follow"], 1, "--follow is for offline replay only")
