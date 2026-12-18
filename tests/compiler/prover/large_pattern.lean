-- A large Nat pattern must not supply a negative constant to signed bounds.
def grow (n : UInt64) : Nat :=
  match n.toNat with
  | 0xfffffffffffffffc => n.toNat + 5
  | _ => 0

def main : IO Unit := IO.println s!"{grow 0xfffffffffffffffc}"
