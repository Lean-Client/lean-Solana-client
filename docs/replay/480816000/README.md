# Epoch 1114 signer records

The public Lean node computed the epoch **1114** stake set when replay entered epoch **1113** at mainnet slot **480,816,000**. The input snapshot contained stakes through 1113. The operator retained the two signer tables and checkpoint information. The native boundary block ID and the finality certificate are missing, so this is a partial record.

[Original request in issue #8](https://github.com/Lean-Client/lean-Solana-client/issues/8)

## Public data

| Download | Role | Ranked validators | Stake in lamports |
| --- | --- | ---: | ---: |
| [signers-1113.csv](signers-1113.csv?raw=true) | Signer set for a certificate naming slot 480,816,000 | 643 | 414,352,309,784,754,445 |
| [signers-1114.csv](signers-1114.csv?raw=true) | Set computed for the following epoch | 642 | 414,180,490,568,244,030 |

Ranks start at zero. The vote account and node identity use base58. The BLS public key is 48 bytes in hexadecimal. Read `stake_lamports` as an integer. Preserve full precision when summing stakes.

## Check the tables

Download both CSVs and [verify.py](verify.py?raw=true) into one directory or use the files in this checkout. In that directory, run the following command with Python 3.9 or later. It uses only the standard library and runs offline.

```sh
python3 -I verify.py
```

The verifier checks row counts, unique identifiers, rank order and stake totals. It reconstructs each 120-byte signer record and checks the SHA-256 of the concatenated records against the operator's retained signer export. Each row contributes 32 bytes for the vote account, 32 for the node identity, 48 for the BLS public key and 8 for the unsigned stake in little-endian order. Rank determines row order and takes no bytes.

| Epoch | Bytes | SHA-256 of packed signer records |
| --- | ---: | --- |
| 1113 | 77,160 | `98254a6197a0fcb82834bb42561657e3e34a1c35f4f74c62000d1ca17560e68e` |
| 1114 | 77,040 | `732b4511d5ffd5100f4c2e8d48ab89902fccfc12a7053aa2806d4bf806768fb6` |

These digests let another operator compare their own `signers-<epoch>.bin` files. They establish consistency with the published record. Independent verification of the stake derivation requires replay inputs. Verifying finality also requires the signed certificate and the block it names.

## Replay history

The snapshot loader, archived replay progress and retained stake records give the following sequence. Times are UTC.

| Stage | Slot | Bank hash |
| --- | ---: | --- |
| Verified snapshot | 480,717,690 | `9DYP2qYWB81aaiwEf7DswJaNfcwAz43U4sGUFD8tcWD8` |
| Checkpoint used to start live replay | 480,722,190 | `2y3qaVP9NSL7UPL4q2afuwukr4Yk5h4g1tyNhhwubj3A` |

1. The snapshot identifier was `3D6LqAeCdPqJeMpmsjDFLDbZdChNjxq8S5QbuM6eA6YM`. Its manifest listed stake sets for epochs 1109 through 1113. The retained 1113 stake record matches the one extracted from that manifest.
2. Offline replay reached the checkpoint bank hash above. The live replay process resumed there on December 12, 2026 at 22:02:29.
3. The same process reported slot 480,815,999 and then 480,816,000. At 01:03:58 on December 13 it reported 93,770 blocks executed since resuming, with all bank hashes matching. Its epoch transition recorded 642 validators. The node wrote the epoch 1114 stakes and signer tables at that time.
4. We independently encoded both retained stake tables and compared every byte with the corresponding signer export. The Lean client and the separate Python calculation agreed.

## What would complete the record

The operator logs include a hypothetical leader block for slot 480,816,000. Its ID cannot identify the block the network finalized. The client [retires covered block files at checkpoint](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/client/RunReplay.lean#L837-L852). We could not recover the original boundary block or the later certifying footer from this run. The cumulative certificate counter cannot identify a specific certificate.

To independently reproduce this transition, preserve the verified snapshot or an equivalent checkpoint, the intervening blocks and the exact execution build and options. For finality, retain the native ID of the boundary block plus the later footer with all aggregate signatures and signer bitmaps, plus the certifying block’s shred version. If the certificate names a descendant, retain the parent chain back to the boundary. Select the signer set for the certified slot.

The following public source matches the historical replay implementation for the relevant operations.

- [Computing the next epoch's stake set](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/client/RunReplay.lean#L744-L754) and [persisting it on the final chain](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/client/RunReplay.lean#L2921-L2934)
- [Eligibility and ranking](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/lib/Solana/Alpenglow.lean#L137-L172) and [signer serialization](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/client/RunReplay.lean#L2232-L2244)
- [Signer selection for the certified slot](https://github.com/Lean-Client/lean-Solana-client/blob/801275b63be1e0d5267b5bf5c642ac6452812992/client/RunReplay.lean#L2778-L2789)
