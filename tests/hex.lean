import Encoding.Hex

def main : IO Unit := do
  IO.println (Hex.encode (Hex.decode "00ff10AB"))
  IO.println (Hex.decode "").size
  IO.println (Hex.decode "0g").size
  IO.println (Hex.decode "zz").size
  IO.println (Hex.decode "00zz11").size
  IO.println (Hex.decode "abc").size
  IO.println (Hex.decode "0").size
