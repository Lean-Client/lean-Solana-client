import Solana.SlotTiming

open SlotTiming

def main : IO Unit := do
  let genesis := effective 0 32 0
  let schedule : Array (UInt64 × UInt64) := #[(genesis, 200000000), (genesis, 250000000)]
  let endTime : UInt64 := 1797380937202617963
  IO.println s!"slot 12 as of 13: {timestamp 300000000 schedule 12 13 endTime / 1000000000}"
  IO.println s!"31 and 32: {timestamp 300000000 schedule 30 32 1000000000}"
  IO.println s!"mixed reductions: {timestamp 400 #[(100, 200), (50, 250)] 49 100 20000}"
  IO.println s!"warmup: {effective 224 432000 31} {effective 224 432000 32} {effective 224 432000 96} {effective 224 432000 224}"
  IO.println s!"clamp: {timestamp 400 #[] 0 2 500}, no change: {timestamp 400 #[] 2 2 500}"
