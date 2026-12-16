import Solana.IntegerRewards

def main : IO Unit := do
  let gates : Array (UInt64 × UInt64) := #[(32, 200000000), (32, 250000000), (32, 300000000), (32, 350000000)]
  for n in [0:3] do
    let slot := n.toUInt64 * 32
    let reward := IntegerRewards.budget 300000000 gates slot 32 503000512465221391
    match reward with
    | some amount => IO.println s!"slot {slot} at fixed supply: {amount}"
    | none => IO.println "unexpected unsupported schedule"
  let rate := IntegerRewards.decay 80000000000000 300000000 32
  IO.println s!"rate after 32 slots: {rate}"
  IO.println s!"another 32 shorter slots: {IntegerRewards.decay rate 200000000 32}"
