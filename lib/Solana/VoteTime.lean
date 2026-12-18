import Solana.Features
import Solana.Snapshot

/-! Vote timestamps use the duration of every slot after the vote through the producing slot.
As in Agave's SlotParamsArchive, each reduction applies from the epoch after activation. -/
namespace VoteTime

/-- Last slot of the activation epoch. Warmup epochs start at 32 slots and double in length. -/
def lastSlot (m : Snapshot.Manifest) (activation : UInt64) : UInt64 := Id.run do
  if activation < m.firstNormalSlot then
    let mut start : UInt64 := 0
    let mut width : UInt64 := 32
    while width < m.firstNormalSlot - start do
      if activation < start + width then
        return start + width - 1
      start := start + width
      if width >= 0x8000000000000000 then
        break
      width := width * 2
    return m.firstNormalSlot - 1
  if m.slotsPerEpoch == 0 then
    return 0xFFFFFFFFFFFFFFFF
  let more := m.slotsPerEpoch - 1 - (activation - m.firstNormalSlot) % m.slotsPerEpoch
  return if activation + more < activation then 0xFFFFFFFFFFFFFFFF else activation + more

/-- Each pair sets a duration in nanoseconds for slots strictly after its first component.
Newest first. The last pair covers the genesis regime. -/
structure Schedule where
  durations : Array (UInt64 × UInt64)

def schedule (m : Snapshot.Manifest) (accounts : Array Sbpf.Account) (slot : UInt64) : Schedule := Id.run do
  let mut durations : Array (UInt64 × UInt64) := Array.emptyWithCapacity 5
  let gates : Array (Nat × UInt64) := #[(Features.slot200, 200000000), (Features.slot250, 250000000),
    (Features.slot300, 300000000), (Features.slot350, 350000000)]
  let mut earliest : UInt64 := 0xFFFFFFFFFFFFFFFF
  for gate in gates do
    if h : gate.1 < accounts.size then
      match Features.activatedAt accounts[gate.1] slot with
      | none => pure ()
      | some activated =>
        let after := lastSlot m activated
        -- A longer duration never replaces a shorter one, including at coincident gates.
        if gate.2 < m.nsPerSlot && after < earliest then
          durations := durations.push (after, gate.2)
          earliest := after
  return ⟨durations.push (0, m.nsPerSlot)⟩

/-- Count back over (voted, current]. A time before the unsigned clock's origin cannot
advance a vote's timestamp. Check the product before multiplying to avoid wrapping. -/
def timestamp (times : Schedule) (voted current produced : UInt64) : UInt64 := Id.run do
  let mut cursor := current
  let mut time := produced
  for part in times.durations do
    let start := max voted part.1
    if start < cursor then
      if part.2 != 0 && cursor - start > time / part.2 then
        return 0
      time := time - (cursor - start) * part.2
      cursor := start
  return time

end VoteTime
