-- The first word outside the signed range must keep its multiplication check.
def twice (n : Nat) : Nat :=
  match n with
  | 0x8000000000000000 => 2 * n
  | _ => 0

def main : IO Unit := IO.println s!"{twice 0x8000000000000000}"
