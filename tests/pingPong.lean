import Solana.Gossip
import Solana.Repair

/-! A repair ping, repair pong and gossip pong have identical lengths. Their little-endian
tags are outside the signed fields. Exercise the actual writers and verification helpers. -/

def tagged (packet : ByteArray) (kind : UInt8) : Bool :=
  packet.size == 132 && packet.extract 0 4 == ((((ByteArray.empty.push kind).push 0).push 0).push 0)

def changed (packet : ByteArray) (offset : Nat) : ByteArray :=
  packet.set! offset (packet[offset]! ^^^ 1)

def main : IO Unit := do
  let sender := Sha256.hash "ping fixture".toUTF8
  let receiver := Sha256.hash "pong fixture".toUTF8
  let from_ := Ed25519.publicKey sender
  let to := Ed25519.publicKey receiver
  let token := Sha256.hash "challenge".toUTF8
  let mut kinds := true
  for request in (#[8, 9, 10, 11, 12, 13, 14] : Array UInt64) do
    let packet := Repair.ping request sender from_ token
    let kind : UInt8 := if request == 11 then 1 else if request == 12 || request == 13 then 2 else 0
    kinds := kinds && tagged packet kind && Repair.isPing packet == (kind == 0)
  let ping := Repair.ping 8 sender from_ token
  IO.println s!"repair pings: {kinds && ping.extract 4 36 == from_ && ping.extract 36 68 == token}"
  let reply := Repair.pong receiver to ping
  let gossip := Gossip.pong receiver to token
  let digest := Sha256.hash ("SOLANA_PING_PONG".toUTF8 ++ token)
  let fields := reply.extract 4 36 == to && reply.extract 36 68 == digest && reply.extract 4 132 == gossip.extract 4 132
  IO.println s!"signed reply: {tagged reply 7 && tagged gossip 5 && fields && Repair.isRequest reply && Repair.pongGenuine reply}"
  IO.println s!"distinct kinds: {!(Repair.pongGenuine gossip) && !(Repair.pongGenuine ping) && !(Repair.isPing reply) && !(Repair.isPing gossip)}"
  let mut refused := true
  for packet in #[ping, reply] do
    for invalid in #[packet.extract 0 131, packet.push 0, changed packet 3, changed packet 4, changed packet 36, changed packet 131] do
      refused := refused && !(Repair.isPing invalid) && !(Repair.pongGenuine invalid)
  IO.println s!"wrong sizes, tags and damaged fields refused: {refused}"
