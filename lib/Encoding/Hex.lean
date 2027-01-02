/-! # Hexadecimal encoding -/

namespace Hex

def digit (n : UInt8) : UInt8 := if n < 10 then 48 + n else 87 + n

/-- Lower-case hex string of `b`. -/
def encode (b : ByteArray) : String := Id.run do
  let mut out := ByteArray.emptyWithCapacity (b.size * 2)
  for x in b do
    out := out.push (digit (x >>> 4))
    out := out.push (digit (x &&& 15))
  return String.fromUTF8! out

/-- The value of a hex digit, or 16 if `c` is not one. -/
def value (c : UInt8) : UInt8 :=
  if c >= 48 && c <= 57 then c - 48
  else if c >= 97 && c <= 102 then c - 87
  else if c >= 65 && c <= 70 then c - 55
  else 16

/-- Decodes a hex string (no separators, even length).
Returns an empty array if the length is odd or a character is not a hex digit. -/
def decode (s : String) : ByteArray := Id.run do
  let raw := s.toUTF8
  if raw.size % 2 != 0 then
    return ByteArray.empty
  let mut out := ByteArray.emptyWithCapacity (raw.size / 2)
  for h : i in [0:raw.size / 2] do
    have : i < raw.size / 2 := h.upper
    let hi := value (raw[2 * i]'(by omega))
    let lo := value (raw[2 * i + 1]'(by omega))
    if hi == 16 || lo == 16 then
      return ByteArray.empty
    out := out.push ((hi <<< 4) ||| lo)
  return out

end Hex
