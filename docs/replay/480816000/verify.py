"""Check the two published signer tables against the recorded replay output."""
import csv
import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
FIELDS = ["rank", "vote_account", "node_identity", "bls_public_key_hex", "stake_lamports"]
# Row count, total lamports, SHA-256 of RunReplay.signersBytes.
RECORDS = {
    1113: (643, 414352309784754445, "98254a6197a0fcb82834bb42561657e3e34a1c35f4f74c62000d1ca17560e68e"),
    1114: (642, 414180490568244030, "732b4511d5ffd5100f4c2e8d48ab89902fccfc12a7053aa2806d4bf806768fb6"),
}


def address(text):
    if not 32 <= len(text) <= 44 or any(c not in BASE58 for c in text):
        raise ValueError("invalid base58 address")
    n = 0
    for char in text:
        n = n * 58 + BASE58.index(char)
    zeros = len(text) - len(text.lstrip("1"))
    raw = bytes(zeros) + n.to_bytes((n.bit_length() + 7) // 8, "big")
    if len(raw) != 32:
        raise ValueError("address must decode to 32 bytes")
    return raw


def check(path, epoch):
    expected_count, expected_total, expected_hash = RECORDS[epoch]
    votes, nodes, keys = set(), set(), set()
    previous = None
    total = 0
    digest = hashlib.sha256()
    with path.open(encoding="ascii", newline="") as f:
        rows = csv.reader(f, strict=True)
        if next(rows, None) != FIELDS:
            raise ValueError("unexpected column names")
        for i, row in enumerate(rows):
            if len(row) != 5 or row[0] != str(i) or i >= expected_count:
                raise ValueError(f"unexpected record at rank {i}")
            vote, node = address(row[1]), address(row[2])
            if not re.fullmatch("[0-9a-f]{96}", row[3]):
                raise ValueError(f"invalid BLS encoding at rank {i}")
            key = bytes.fromhex(row[3])
            if vote in votes or node in nodes or key in keys:
                raise ValueError(f"duplicate validator field at rank {i}")
            votes.add(vote)
            nodes.add(node)
            keys.add(key)
            if not re.fullmatch("[1-9][0-9]{0,19}", row[4]) or int(row[4]) >= 2**64:
                raise ValueError(f"invalid lamport amount at rank {i}")
            stake = int(row[4])
            order = (-stake, key)
            if previous is not None and previous >= order:
                raise ValueError(f"out of order at rank {i}")
            previous = order
            total += stake
            digest.update(vote + node + key + stake.to_bytes(8, "little"))
    if len(votes) != expected_count or total != expected_total:
        raise ValueError("record count or stake total differs")
    if digest.hexdigest() != expected_hash:
        raise ValueError("packed signer digest differs")
    print(f"Epoch {epoch} matched {len(votes)} validators and {total} lamports")


if __name__ == "__main__":
    for epoch in RECORDS:
        try:
            check(ROOT / f"signers-{epoch}.csv", epoch)
        except (OSError, ValueError, csv.Error) as error:
            sys.exit(f"Epoch {epoch} failed. {error}")
