import Solana.Alpenglow
import Solana.VoteTime

def active (gates : Array (Nat × UInt64)) : Array Sbpf.Account := Id.run do
  let mut accounts : Array Sbpf.Account := #[]
  for h : i in [0:Features.keys.size] do
    let mut data := ByteArray.empty
    for gate in gates do
      if i == gate.1 then
        data := Wire.putU64 (ByteArray.empty.push 1) gate.2
    accounts := accounts.push ⟨Features.keys[i], Features.program, 1, data, false⟩
  return accounts

def main : IO Unit := do
  let m := { Snapshot.Manifest.failed "" with nsPerSlot := 300000000, slotsPerEpoch := 32 }
  let all := active #[(Features.slot350, 0), (Features.slot300, 0), (Features.slot250, 0), (Features.slot200, 0)]
  let times := VoteTime.schedule m all 3
  -- The slot 13 footer must leave the timestamp fields from slot 11 alone.
  let nanos := VoteTime.timestamp times 12 13 1797380937202617963
  let before := { Alpenglow.notVoteState with timestampSlot := 11, timestamp := 1797380936 }
  let after := before.voted 12 nanos
  IO.println s!"slot 12: {nanos} ns, last timestamp {after.timestamp} at slot {after.timestampSlot}"
  -- One 300 ms slot (31), then two 200 ms slots (32 and 33).
  IO.println s!"across epoch 1: {VoteTime.timestamp times 30 33 1000000000}"
  let mixed := active #[(Features.slot350, 0), (Features.slot300, 64), (Features.slot250, 32), (Features.slot200, 97)]
  let normal := { m with nsPerSlot := 400000000 }
  let later := VoteTime.schedule normal mixed 128
  -- 1 at 400 ms, 32 at 350, 64 at 250 (the later 300 ms gate has no effect), 1 at 200.
  IO.println s!"several epochs: {VoteTime.timestamp later 30 128 30000000000}"
  let early := VoteTime.schedule m mixed 1
  IO.println s!"longer and future gates ignored: {VoteTime.timestamp early 127 128 1000000000}"
  let warm := { m with warmup := true, firstNormalSlot := 224, firstNormalEpoch := 3, slotsPerEpoch := 128 }
  for s in (#[0, 31, 32, 95, 96, 223, 224, 351, 352] : Array UInt64) do
    IO.println s!"active {s}, last old slot {VoteTime.lastSlot warm s}"
  IO.println s!"empty and clamped ranges: {VoteTime.timestamp times 13 12 5} {VoteTime.timestamp times 0 2 5} {VoteTime.timestamp times 0 0xFFFFFFFFFFFFFFFF 1}"
