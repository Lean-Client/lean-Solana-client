import RunReplay

/-! A block overwrites one account in several phases. Compare the entire net change
with a serial recomputation over all live accounts, including one that never changed. -/

def account (key amount : UInt64) : Sbpf.Account :=
  ⟨Sha256.hash (RunReplay.u64 key), Sbpf.systemProgram, amount, RunReplay.u64 amount, false⟩

def contribution (a : Sbpf.Account) : ByteArray :=
  LtHash.contribution a.lamports a.data a.executable a.owner a.key

def recompute (accounts : Array Sbpf.Account) : Array UInt64 := Id.run do
  let mut sum := LtHash.zero
  for a in accounts do
    sum := LtHash.mixAccount sum a.lamports a.data a.executable a.owner a.key false
  return sum

def main : IO Unit := do
  let original := account 1 100
  let removed := account 2 60
  let untouched := account 3 40
  let created := account 4 15
  let opening := account 1 115
  let feeOnly := account 1 105
  let recreated := account 1 80
  let closed := RunReplay.absent original.key
  let empty := RunReplay.Held.empty 16
  let held := ((empty.keep original false (contribution original)).keep removed false ByteArray.empty).keep untouched false ByteArray.empty
  let base : RunReplay.World := ⟨#[], #[], held, #[], empty, ByteArray.empty⟩
  let (first, index) := RunReplay.Touched.empty.record base original
  let opened := base.keep opening true
  let (second, again) := first.record opened opening
  -- A failed transaction kept only the fee. The next write deletes the account, then it is recreated.
  let paid := opened.keep feeOnly true
  let (third, paidAt) := second.record paid feeOnly
  let deleted := paid.keep closed true
  let (fourth, reopened) := third.record deleted closed
  let world := ((deleted.keep recreated true).keep (RunReplay.absent removed.key) true).keep created true
  let (fifth, _) := fourth.record base removed
  let (table, createdAt) := fifth.record base (RunReplay.absent created.key)
  let stable := index == again && index == paidAt && index == reopened && table.before.size == 3
  IO.println s!"first write retained: {stable && table.hashes[0]! == contribution original}"
  let short := { table with hashes := table.hashes.pop }
  IO.println s!"short hash table refused: {(short.net world.top).isNone}, missing postimage refused: {(table.net empty).isNone}"
  let prior := recompute #[original, removed, untouched]
  let expected := LtHash.bytes (recompute #[recreated, untouched, created])
  let early := { RunReplay.Aside.empty with
    doneIdx := #[index, createdAt], doneAcc := #[feeOnly, created],
    doneHash := #[contribution feeOnly, contribution created] }
  for plan in #[RunReplay.Aside.empty, early] do
    let (updated, sum) ← RunReplay.latticeMoved world #[] prior table plan
    let correct := LtHash.bytes sum == expected && expected.size == 2048
    let cache := updated.hashOf original.key == contribution recreated && (updated.hashOf removed.key).size == 0
    IO.println s!"early hashes {plan.doneIdx.size}: all 2048 bytes agree {correct}, final hashes cached {cache}"
