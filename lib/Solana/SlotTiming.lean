import Encoding.Base58

/-! The vote timestamp clock. Reduction gates take effect in the epoch
after activation. They are ordered from shortest to longest so each
interval is counted exactly once, even with coincident activations. -/
namespace SlotTiming

def gates : Array (ByteArray × UInt64) :=
  #[(Base58.decode "iBRLjhJnkmDZgNoZRDMW11d8ZV7HvsL3vAyRjZB5npW", 200000000),
    (Base58.decode "iBRLMc81UjRa8fn8A6eE8bJTnRbgQoPTynM51akENCV", 250000000),
    (Base58.decode "iBRLL3k18HST852F1Mf3Lv83waTNQmmqvKDxvYGwQFL", 300000000),
    (Base58.decode "iBRL5RuWhw4yqaAZu96RUULHckHTZAoe2b77qaV38JZ", 350000000)]

def effective (firstNormal slotsPerEpoch activation : UInt64) : UInt64 := Id.run do
  if activation < firstNormal then
    let mut boundary : UInt64 := 32
    for _ in [0:58] do
      if activation < boundary then return boundary
      boundary := boundary * 2 + 32
    return firstNormal
  if slotsPerEpoch == 0 then return 0xFFFFFFFFFFFFFFFF
  let rest := slotsPerEpoch - (activation - firstNormal) % slotsPerEpoch
  if activation > 0xFFFFFFFFFFFFFFFF - rest then return 0xFFFFFFFFFFFFFFFF
  return activation + rest

/-- Subtract a duration from a nonnegative producer time, clamping
pre-genesis estimates to zero since they cannot advance a vote clock. -/
def earlier (time count width : UInt64) : UInt64 :=
  if width == 0 then time else if count > time / width then 0 else time - count * width

/-- Subtract the duration of slots (voted, current]. Supply the positive
effective slots in the order of gates (shortest duration first). -/
def timestamp (baseline : UInt64) (schedule : Array (UInt64 × UInt64))
    (voted current time : UInt64) : UInt64 := Id.run do
  if voted >= current then return time
  let mut remaining := current
  let mut result := time
  for gate in schedule do
    if gate.2 < baseline && gate.1 != 0 && gate.1 <= remaining then
      let edge := max voted (gate.1 - 1)
      result := earlier result (remaining - edge) gate.2
      remaining := edge
  return earlier result (remaining - voted) baseline

end SlotTiming
