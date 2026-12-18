import Solana.Alpenglow

/-! Agave 4.5 integer vote rewards (SIMD-0607), restricted to full
inflation and double disinflation active at genesis, no warmup. -/
namespace IntegerRewards

def yearNs : UInt64 := 31556925993600000

/-- Q64 exp(-x) for the 30% taper. The logarithm is the sum of the
32 odd-power terms (z=30/170), each floored as in SIMD-0607.
The supported 200–400 ms durations keep x below 2^37. -/
def factor (ns : UInt64) : UInt64 :=
  let x := Alpenglow.ratio 6579491408342498054 ns yearNs 1
  let second := Fast.mulHi x x / 2
  let third := Fast.mulHi second x / 3
  0 - (x - second + third)

/-- Right-to-left exponentiation. The Q64 identity 2^64 does not fit
in a word, so skip multiplication by it when selecting the first bit. -/
def decay (rate ns count : UInt64) : UInt64 := Id.run do
  if count == 0 then return rate
  let mut power := factor ns
  let mut acc : UInt64 := 0
  let mut first := true
  let mut n := count
  for _ in [0:64] do
    if n == 0 then break
    if n &&& 1 != 0 then
      acc := if first then power else Fast.mulHi acc power
      first := false
    n := n >>> 1
    power := Fast.mulHi power power
  return Fast.mulHi rate acc

/-- Schedule entries arrive shortest first as in SlotTiming.gates.
Discard reductions superseded before they take effect. Apply each
remaining interval in chronological order with a floor at each cut. -/
def budget (baseline : UInt64) (schedule : Array (UInt64 × UInt64))
    (start slots supply : UInt64) : Option UInt64 := Id.run do
  if baseline < 200000000 || baseline > 400000000 || slots == 0 || slots > 432000 then
    return none
  let mut cuts : Array (UInt64 × UInt64) := Array.emptyWithCapacity 4
  let mut endAt := start + 1
  for gate in schedule do
    if gate.2 <= baseline && gate.1 < endAt then
      cuts := cuts.push gate
      endAt := gate.1
  let mut width := baseline
  let mut cursor : UInt64 := 0
  let mut rate : UInt64 := 80000000000000
  for h : i in [0:cuts.size] do
    have : i < cuts.size := h.upper
    let gate := cuts[cuts.size - 1 - i]'(by omega)
    rate := decay rate width (gate.1 - cursor)
    cursor := gate.1
    width := gate.2
  rate := max 15000000000000 (decay rate width (start - cursor))
  let annual := Alpenglow.ratio supply rate 1000000000000000 1
  return some (Alpenglow.ratio annual (slots * width) yearNs 1)

end IntegerRewards
