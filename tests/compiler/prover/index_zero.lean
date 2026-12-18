-- A literal zero does not bound the intermediate arithmetic either.
def peek (a : ByteArray) (x : Nat) (h : 0 < a.size) : UInt8 :=
  a[0 * (x + 3)]'(by simpa using h)

def main : IO Unit := IO.println s!"{peek (ByteArray.empty.push 9) 0xffffffffffffffff (by decide)}"
