import RunReplay

/-! Compare the indexed ancestry walk with the same walk using a linear search at every link.
The fixture supplies the outcome of certificate checking, without cryptography or I/O. -/

def blockId (s : UInt64) : ByteArray := Sha256.hash (RunReplay.u64 s)

def child (s parent : UInt64) (checked : Bool) : RunReplay.Waiting :=
  let c := { Alpenglow.parse ByteArray.empty with finalSlot := parent, finalBlock := blockId parent }
  let b := { Block.contents #[] with parentId := blockId parent }
  ⟨s, parent, blockId s, 1, c, checked, b, false⟩

def window (n : Nat) (order : UInt64) : Array RunReplay.Waiting := Id.run do
  let mut queue : Array RunReplay.Waiting := #[]
  for j in [0:n] do
    let i := if order == 0 then j else if order == 1 then n - 1 - j else j * 13 % n
    let s := i.toUInt64 + 101
    queue := queue.push (child s (s - 1) false)
  return queue

def agrees (queue : Array RunReplay.Waiting) : Bool := Id.run do
  for root in (#[99, 100, 101, 105, 130, 400] : Array UInt64) do
    for id in #[blockId root, blockId 999, ByteArray.empty] do
      for proven in #[true, false] do
        let (a, b, c, d) := RunReplay.next queue root id proven
        let (e, f, g, h) := RunReplay.selectNext queue root id proven #[]
        if a != e || b != f || c != g || d != h then
          return false
  return true

def main : IO Unit := do
  let mut ok := true
  for n in #[0, 1, 8, 9, 16, 32, 64] do
    for order in (#[0, 1, 2] : Array UInt64) do
      ok := ok && agrees (window n order)
  IO.println s!"short, forward, reverse and interleaved: {ok}"
  let long := window 256 0
  let (first, last, conflict, missing) := RunReplay.next long 100 (blockId 100) false
  IO.println s!"full window: {first} via {last}, no conflict {conflict == Sbpf.notFound}, missing {missing}"
  let base := window 16 2
  let gap := (base.push (child 300 222 true)).push (child 125 122 false)
  let outside := (base.push (child 400 101 true)).push (child 401 400 true)
  let duplicate := { child 101 100 true with id := blockId 987 }
  let wrong := ({ child 119 101 true with block := { Block.contents #[] with parentId := blockId 987 } })
  let mixed := ((base.push wrong).push (child 120 119 true)).push (child 121 102 true)
  IO.println s!"gaps, conflicts, out of range: {agrees gap && agrees mixed && agrees outside}"
  let mut before := #[duplicate]
  for w in base do
    before := before.push w
  let after := base.push duplicate
  let (a, _, _, needed) := RunReplay.next before 100 (blockId 100) false
  let (b, _, _, _) := RunReplay.next after 100 (blockId 100) false
  IO.println s!"first occurrence wins: {a == Sbpf.notFound && needed == 101 && b == 0 && agrees before && agrees after}"
