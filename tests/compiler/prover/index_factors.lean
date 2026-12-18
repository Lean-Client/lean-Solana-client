-- A nonzero literal bounds the opposite factor. A possibly zero one does not.
def scaled (a : Array Nat) (x : Nat) (h : 2 * (x + 1) < a.size) : Nat :=
  a[2 * (x + 1)]'h

def lookup (a : Array Nat) (x y z : Nat) (h : (x + y) * z < a.size) : Nat :=
  a[(x + y) * z]'h

def main : IO Unit := do
  IO.println s!"{scaled #[1, 2, 3] 0 (by decide)}"
  IO.println s!"{lookup #[1, 2, 3] 1 1 1 (by decide)}"
  IO.println s!"{lookup #[9] 0xffffffffffffffff 2 0 (by decide)}"
