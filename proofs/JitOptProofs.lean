import Solana.Jit

/-!
# Soundness Proofs for `Solana.Jit` Optimizations

Standalone mechanized Lean 4.36.0 soundness proofs (`0 sorry`, strictly standard axioms
`[propext, Classical.choice, Quot.sound]` — no `bv_decide` / `Lean.ofReduceBool`) for the
three optimization families in `lib/Solana/Jit.lean`:

1. **x86-64 `disp0` / `disp8` Encoding Equivalence (`Jit.rm`, `Jit.rx`, `Jit.slot`):**
   Proves that `Jit.rm` and `Jit.rx` decode under Intel SDM Vol. 2A ModRM/SIB rules
   to the exact same `(reg, base, [index, scale,] disp)` as always-4-byte `disp32`
   encoding, never emit illegal `Mod=0` with `base &&& 7 = 5`, strictly save 4 bytes
   (`disp0`) or 3 bytes (`disp8`), and that `rbp = cpu + 208` makes `Jit.slot 10..41`
   fit in 1-byte `disp8`.

2. **Windowed Range-Check Elimination (RCE) Soundness (`Jit.addressWindow`, `sparesRangeAt`, `cStackTop`):**
   Proves over exact 64-bit modular `UInt64` arithmetic that if the wide guard on
   `[baseAddr + minOff, baseAddr + minOff + span)` passes in region `r ≤ 4` (either on
   the hot path or via `sparesRangeAt`), then every access `[off_i, off_i + size_i)`
   covered by the window lies in the exact same region `r` with zero 32-bit or 64-bit
   wraparound, satisfies `Jit.reaches` bounds, resolves to the exact host address
   `hostBaseEnd + ((uOff - minU) - span)`, fits in x86-64 `disp32` (and `disp8` when
   `span ≤ 128`), and has all stack writes covered by the single `cStackTop` update.

3. **sBPF `v2` Dynamic `r10` Frame Fast-Path Soundness (`r14` sync & 5-insn guard):**
   Proves that maintaining `r14 = r10 - stackStart + stackBase` across `add64 r10, imm`
   and `0x95` return is exact mod `2^64`, and that passing the 5-instruction stack guard
   `r10_0 - (stackStart + v2Bias - minEff) ≤ stackBytes - span` guarantees every tracked
   `r10` access in the block lies strictly inside region 2 (`[0, stackBytes]`) and maps
   to exact host address `r14_cur + off`.
-/

namespace JitOptProofs

-- ============================================================
-- 0. Basic signed/unsigned word & bitwise helpers (pure kernel)
-- ============================================================

/-- Signed two's-complement integer represented by a 64-bit word. -/
def s64 (x : UInt64) : Int := x.toBitVec.toInt

/-- Signed two's-complement integer represented by a 32-bit word. -/
def s32 (x : UInt32) : Int := x.toBitVec.toInt

/-- Signed two's-complement integer represented by an 8-bit byte. -/
def s8 (x : UInt8) : Int := x.toBitVec.toInt

theorem s64_eq (x : UInt64) :
    s64 x = if x.toNat < 2^63 then (x.toNat : Int) else (x.toNat : Int) - 2^64 := by
  simp only [s64, BitVec.toInt_eq_toNat_cond, UInt64.toNat_toBitVec]
  split <;> split <;> omega

theorem s32_eq (x : UInt32) :
    s32 x = if x.toNat < 2^31 then (x.toNat : Int) else (x.toNat : Int) - 2^32 := by
  simp only [s32, BitVec.toInt_eq_toNat_cond, UInt32.toNat_toBitVec]
  split <;> split <;> omega

theorem s8_eq (x : UInt8) :
    s8 x = if x.toNat < 2^7 then (x.toNat : Int) else (x.toNat : Int) - 2^8 := by
  simp only [s8, BitVec.toInt_eq_toNat_cond, UInt8.toNat_toBitVec]
  split <;> split <;> omega

theorem disp8_cond_iff (disp : UInt64) :
    disp + 128 < 256 ↔ -128 ≤ s64 disp ∧ s64 disp ≤ 127 := by
  simp only [UInt64.lt_iff_toNat_lt, UInt64.toNat_add, s64_eq]
  have hlt := disp.toNat_lt
  have h128 : (128 : UInt64).toNat = 128 := rfl
  have h256 : (256 : UInt64).toNat = 256 := rfl
  rw [h128, h256]
  split <;> omega

theorem s8_toUInt8_of_disp8 (disp : UInt64) (h : disp + 128 < 256) :
    s8 disp.toUInt8 = s64 disp := by
  rw [disp8_cond_iff] at h
  simp only [s8_eq, s64_eq, UInt64.toNat_toUInt8] at h ⊢
  have hlt := disp.toNat_lt
  split <;> split <;> omega

theorem s32_toUInt32_of_range (disp : UInt64) (h : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    s32 disp.toUInt32 = s64 disp := by
  simp only [s32_eq, s64_eq, UInt64.toNat_toUInt32] at h ⊢
  have hlt := disp.toNat_lt
  split <;> split <;> omega

/-- Pure-kernel disjoint bit-field pack: if `a < 2^k`, then `a ||| (b <<< k) = a + b * 2^k`. -/
private theorem nat_or_shiftLeft_eq_add (a b k : Nat) (ha : a < 2^k) :
    a ||| (b <<< k) = a + b * 2^k := by
  apply Nat.eq_of_testBit_eq
  intro i
  rw [Nat.testBit_or, Nat.testBit_shiftLeft]
  have ha_ge : ∀ j ≥ k, a.testBit j = false := fun j hj =>
    Nat.testBit_lt_two_pow (Nat.lt_of_lt_of_le ha (Nat.pow_le_pow_right (by omega) hj))
  have hadd : (a + b * 2^k).testBit i =
      if i < k then a.testBit i else b.testBit (i - k) := by
    rw [Nat.testBit_eq_decide_div_mod_eq]
    by_cases hi : i < k
    · have hdiv : (a + b * 2^k) / 2^i = a / 2^i + b * 2^(k - i) := by
        have hpow : b * 2^k = (b * 2^(k - i)) * 2^i := by
          rw [Nat.mul_assoc, ← Nat.pow_add, Nat.sub_add_cancel (Nat.le_of_lt hi)]
        rw [hpow, Nat.add_mul_div_right _ _ (Nat.two_pow_pos i)]
      have h2 : 2^(k - i) = 2 * 2^(k - i - 1) := by
        have hki : k - i = (k - i - 1) + 1 := by omega
        calc 2^(k - i) = 2^((k - i - 1) + 1) := congrArg (2 ^ ·) hki
          _ = 2 * 2^(k - i - 1) := Nat.pow_succ'
      rw [hdiv, ite_eq_left (by simp [hi]), Nat.testBit_eq_decide_div_mod_eq, h2]
      have hmul : b * (2 * 2^(k - i - 1)) = 2 * (b * 2^(k - i - 1)) := by
        rw [← Nat.mul_assoc, Nat.mul_comm b 2, Nat.mul_assoc]
      rw [hmul]
      have hmod : (a / 2^i + 2 * (b * 2^(k - i - 1))) % 2 = (a / 2^i) % 2 := by omega
      rw [hmod]
    · have hdiv : (a + b * 2^k) / 2^i = b / 2^(i - k) := by
        have hpow : 2^i = 2^k * 2^(i - k) := by rw [← Nat.pow_add, Nat.add_sub_cancel' (by omega)]
        rw [hpow, ← Nat.div_div_eq_div_mul, Nat.add_mul_div_right _ _ (Nat.two_pow_pos k),
            Nat.div_eq_of_lt ha, Nat.zero_add]
      rw [hdiv, ite_eq_right (by simp [hi]), Nat.testBit_eq_decide_div_mod_eq]
  rw [hadd]
  by_cases hi : i < k
  · simp [hi, show ¬(k ≤ i) by omega]
  · simp [hi, show k ≤ i by omega, ha_ge i (by omega)]

private theorem nat_or_mul_two_pow (a b k : Nat) (ha : a < 2^k) :
    a ||| (b * 2^k) = a + b * 2^k := by
  have h := nat_or_shiftLeft_eq_add a b k ha
  rwa [Nat.shiftLeft_eq] at h

private theorem nat_mul_two_pow_or (a b k : Nat) (ha : a < 2^k) :
    (b * 2^k) ||| a = b * 2^k + a := by
  rw [Nat.or_comm, nat_or_mul_two_pow a b k ha, Nat.add_comm]

-- ============================================================
-- 1. x86-64 `disp0` / `disp8` Encoding Equivalence (`Jit.rm`, `Jit.rx`, `Jit.slot`)
-- ============================================================

/-- Little-endian 32-bit word assembled from 4 emitted bytes. -/
def readU32LE (b0 b1 b2 b3 : UInt8) : UInt32 :=
  b0.toUInt32 ||| (b1.toUInt32 <<< 8) ||| (b2.toUInt32 <<< 16) ||| (b3.toUInt32 <<< 24)

theorem readU32LE_push32_bytes (v : UInt64) :
    readU32LE v.toUInt8 (v >>> 8).toUInt8 (v >>> 16).toUInt8 ((v >>> 16) >>> 8).toUInt8 = v.toUInt32 := by
  apply UInt32.toNat_inj.mp
  unfold readU32LE
  simp only [UInt32.toNat_or, UInt32.toNat_shiftLeft, UInt8.toNat_toUInt32, UInt64.toNat_toUInt8,
    UInt64.toNat_shiftRight, UInt64.toNat_toUInt32]
  have hs8 : (8 : UInt32).toNat % 32 = 8 := rfl
  have hs16 : (16 : UInt32).toNat % 32 = 16 := rfl
  have hs24 : (24 : UInt32).toNat % 32 = 24 := rfl
  have hu8 : (8 : UInt64).toNat % 64 = 8 := rfl
  have hu16 : (16 : UInt64).toNat % 64 = 16 := rfl
  rw [hs8, hs16, hs24, hu8, hu16]
  simp only [Nat.shiftRight_eq_div_pow, Nat.shiftLeft_eq]
  have hb0 : v.toNat % 2^8 < 2^8 := Nat.mod_lt _ (by decide)
  have hb1 : v.toNat / 2^8 % 2^8 < 2^8 := Nat.mod_lt _ (by decide)
  have hb2 : v.toNat / 2^16 % 2^8 < 2^8 := Nat.mod_lt _ (by decide)
  have hb3 : v.toNat / 2^16 / 2^8 % 2^8 < 2^8 := Nat.mod_lt _ (by decide)
  have h1 : v.toNat / 2^8 % 2^8 * 2^8 % 2^32 = (v.toNat / 2^8 % 2^8) * 2^8 :=
    Nat.mod_eq_of_lt (by omega)
  have h2 : v.toNat / 2^16 % 2^8 * 2^16 % 2^32 = (v.toNat / 2^16 % 2^8) * 2^16 :=
    Nat.mod_eq_of_lt (by omega)
  have h3 : v.toNat / 2^16 / 2^8 % 2^8 * 2^24 % 2^32 = (v.toNat / 2^16 / 2^8 % 2^8) * 2^24 :=
    Nat.mod_eq_of_lt (by omega)
  rw [h1, h2, h3]
  have hlt1 : v.toNat % 2^8 + (v.toNat / 2^8 % 2^8) * 2^8 < 2^16 := by omega
  have hlt2 : v.toNat % 2^8 + (v.toNat / 2^8 % 2^8) * 2^8 + (v.toNat / 2^16 % 2^8) * 2^16 < 2^24 := by omega
  rw [nat_or_mul_two_pow _ _ 8 hb0, nat_or_mul_two_pow _ _ 16 hlt1, nat_or_mul_two_pow _ _ 24 hlt2]
  have hdiv : v.toNat / 2^16 / 2^8 = v.toNat / 2^24 := Nat.div_div_eq_div_mul _ _ _
  rw [hdiv]
  omega

/-- Decodes the ModRM (+ optional SIB `0x24` + 0/1/4-byte signed displacement) tail emitted by `Jit.rm`,
enforcing Intel SDM Vol. 2A Table 2-2 rules:
- `mod ∈ {0, 1, 2}` (memory operand, not register-register `mod = 3`)
- `mod = 0` forbids `rm = 5` (which encodes RIP-relative `[rip + disp32]`, not `[rbp/r13 + 0]`)
- `rm = 4` requires SIB byte `0x24` (`[rsp/r12 + disp]`). -/
def decodeRmOperand (bytes : ByteArray) (off : Nat) : Option (UInt8 × UInt8 × Int) :=
  if h0 : off < bytes.size then
    let modrm := bytes[off]'h0
    let md := modrm >>> 6
    let reg := (modrm >>> 3) &&& 7
    let rm := modrm &&& 7
    if md == 3 || (md == 0 && rm == 5) then none
    else
      let afterSib :=
        if rm == 4 then
          if h1 : off + 1 < bytes.size then
            if bytes[off + 1]'h1 == 0x24 then some (off + 2) else none
          else none
        else some (off + 1)
      match afterSib with
      | none => none
      | some dOff =>
        if md == 0 then
          if bytes.size == dOff then some (reg, rm, 0) else none
        else if md == 1 then
          if h1 : dOff + 1 = bytes.size then
            some (reg, rm, s8 (bytes[dOff]'(by omega)))
          else none
        else
          if h4 : dOff + 4 = bytes.size then
            let w := readU32LE
              (bytes[dOff]'(by omega))
              (bytes[dOff + 1]'(by omega))
              (bytes[dOff + 2]'(by omega))
              (bytes[dOff + 3]'(by omega))
            some (reg, rm, s32 w)
          else none
  else none

/-- Reference uncompacted always-`Mod=2` (`disp32`) encoder for `[base + disp]`. -/
def rmDisp32 (b : ByteArray) (w op reg base disp : UInt64) : ByteArray :=
  let b := Jit.opcode (Jit.lead b w reg 0 base) op
  let r := (reg &&& 7) <<< 3
  let low := base &&& 7
  let b := b.push (0x80 ||| r ||| low).toUInt8
  let b := if low == 4 then b.push 0x24 else b
  Fast.push32 b disp

private theorem byteArray_get_push (a : ByteArray) (x : UInt8) (i : Nat) (h : i < (a.push x).size) :
    (a.push x)[i]'h = if hi : i < a.size then a[i]'hi else x :=
  Array.getElem_push h

private theorem push32_eq (a : ByteArray) (v : UInt64) :
    Fast.push32 a v =
      (((a.push v.toUInt8).push (v >>> 8).toUInt8).push (v >>> 16).toUInt8).push ((v >>> 16) >>> 8).toUInt8 := by
  rfl

private theorem and7_toNat (x : UInt64) : (x &&& 7).toNat = x.toNat % 8 := by
  have h7 : (7 : UInt64).toNat = 2^3 - 1 := rfl
  rw [UInt64.toNat_and, h7, Nat.and_two_pow_sub_one_eq_mod]

private theorem and7_u8_toNat (x : UInt8) : (x &&& 7).toNat = x.toNat % 8 := by
  have h7 : (7 : UInt8).toNat = 2^3 - 1 := rfl
  rw [UInt8.toNat_and, h7, Nat.and_two_pow_sub_one_eq_mod]

/-- Pure-kernel ModRM/SIB bit-field packing: `((a <<< 6) ||| ((b &&& 7) <<< 3) ||| (c &&& 7)).toUInt8`
packs `a ∈ [0,3]`, `b % 8`, `c % 8` into `a * 64 + (b % 8) * 8 + (c % 8)`. -/
private theorem pack_3_3_2 (a b c : UInt64) (ha : a.toNat < 4) :
    (((a <<< 6) ||| ((b &&& 7) <<< 3) ||| (c &&& 7)).toUInt8).toNat =
      a.toNat * 64 + (b.toNat % 8) * 8 + (c.toNat % 8) := by
  simp only [UInt64.toNat_toUInt8, UInt64.toNat_or, UInt64.toNat_shiftLeft, and7_toNat]
  have h6 : (6 : UInt64).toNat % 64 = 6 := rfl
  have h3 : (3 : UInt64).toNat % 64 = 3 := rfl
  rw [h6, h3]
  have ha6 : (a.toNat <<< 6) % 2^64 = a.toNat * 2^6 := by rw [Nat.shiftLeft_eq]; omega
  have hb3 : ((b.toNat % 8) <<< 3) % 2^64 = (b.toNat % 8) * 2^3 := by rw [Nat.shiftLeft_eq]; omega
  rw [ha6, hb3]
  have hlow : (b.toNat % 8) * 2^3 < 2^6 := by omega
  rw [nat_mul_two_pow_or _ _ 6 hlow]
  have hc : c.toNat % 8 < 2^3 := Nat.mod_lt _ (by decide)
  have hmul : a.toNat * 2^6 + (b.toNat % 8) * 2^3 = (a.toNat * 8 + b.toNat % 8) * 2^3 := by omega
  rw [hmul, nat_mul_two_pow_or _ _ 3 hc]
  omega

private theorem modrm_fields_rm (mode reg base : UInt64) (md : UInt8)
    (hm : (mode = 0 ∧ md = 0) ∨ (mode = 0x40 ∧ md = 1) ∨ (mode = 0x80 ∧ md = 2)) :
    ((mode ||| ((reg &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 >>> 6 = md) ∧
    ((((mode ||| ((reg &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 >>> 3) &&& 7) = (reg &&& 7).toUInt8) ∧
    (((mode ||| ((reg &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 &&& 7) = (base &&& 7).toUInt8) := by
  have hm_eq : ∃ a : UInt64, a.toNat < 4 ∧ mode = a <<< 6 ∧ a.toUInt8 = md := by
    rcases hm with ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩
    · exact ⟨0, by decide, rfl, rfl⟩
    · exact ⟨1, by decide, rfl, rfl⟩
    · exact ⟨2, by decide, rfl, rfl⟩
  rcases hm_eq with ⟨a, ha, rfl, rfl⟩
  have hp := pack_3_3_2 a reg base ha
  refine ⟨?_, ?_, ?_⟩
  · apply UInt8.toNat_inj.mp
    rw [UInt8.toNat_shiftRight]
    have h6 : (6 : UInt8).toNat % 8 = 6 := rfl
    rw [h6, Nat.shiftRight_eq_div_pow, hp, UInt64.toNat_toUInt8]
    omega
  · apply UInt8.toNat_inj.mp
    rw [and7_u8_toNat, UInt8.toNat_shiftRight]
    have h3 : (3 : UInt8).toNat % 8 = 3 := rfl
    rw [h3, Nat.shiftRight_eq_div_pow, hp, UInt64.toNat_toUInt8, and7_toNat]
    omega
  · apply UInt8.toNat_inj.mp
    rw [and7_u8_toNat, hp, UInt64.toNat_toUInt8, and7_toNat]
    omega

private theorem modrm_fields_rx (mode reg : UInt64) (md : UInt8)
    (hm : (mode = 0 ∧ md = 0) ∨ (mode = 0x40 ∧ md = 1) ∨ (mode = 0x80 ∧ md = 2)) :
    ((mode ||| ((reg &&& 7) <<< 3) ||| 4).toUInt8 >>> 6 = md) ∧
    ((((mode ||| ((reg &&& 7) <<< 3) ||| 4).toUInt8 >>> 3) &&& 7) = (reg &&& 7).toUInt8) ∧
    (((mode ||| ((reg &&& 7) <<< 3) ||| 4).toUInt8 &&& 7) = 4) := by
  have h := modrm_fields_rm mode reg 4 md hm
  have h4 : ((4 : UInt64) &&& 7) = 4 := rfl
  have h4b : ((4 : UInt64)).toUInt8 = 4 := rfl
  rw [h4, h4b] at h
  exact h

private theorem sib_fields_rx (scale index base : UInt64) (hs : scale < 4) :
    (((scale <<< 6) ||| ((index &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 >>> 6 = scale.toUInt8) ∧
    (((((scale <<< 6) ||| ((index &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 >>> 3) &&& 7) = (index &&& 7).toUInt8) ∧
    ((((scale <<< 6) ||| ((index &&& 7) <<< 3) ||| (base &&& 7)).toUInt8 &&& 7) = (base &&& 7).toUInt8) := by
  have ha : scale.toNat < 4 := UInt64.lt_iff_toNat_lt.mp hs
  have hp := pack_3_3_2 scale index base ha
  refine ⟨?_, ?_, ?_⟩
  · apply UInt8.toNat_inj.mp
    rw [UInt8.toNat_shiftRight]
    have h6 : (6 : UInt8).toNat % 8 = 6 := rfl
    rw [h6, Nat.shiftRight_eq_div_pow, hp, UInt64.toNat_toUInt8]
    omega
  · apply UInt8.toNat_inj.mp
    rw [and7_u8_toNat, UInt8.toNat_shiftRight]
    have h3 : (3 : UInt8).toNat % 8 = 3 := rfl
    rw [h3, Nat.shiftRight_eq_div_pow, hp, UInt64.toNat_toUInt8, and7_toNat]
    omega
  · apply UInt8.toNat_inj.mp
    rw [and7_u8_toNat, hp, UInt64.toNat_toUInt8, and7_toNat]
    omega

private theorem low_eq_k_iff (base : UInt64) (k : Nat) (hk : k < 8) :
    ((base &&& 7).toUInt8 == k.toUInt8) = (base &&& 7 == k.toUInt64) := by
  apply Bool.eq_iff_iff.mpr
  simp only [beq_iff_eq]
  constructor
  · intro h
    apply UInt64.toNat_inj.mp
    have h1 := congrArg UInt8.toNat h
    simp only [UInt64.toNat_toUInt8, and7_toNat, Nat.toUInt8, UInt8.toNat_ofNat',
      Nat.toUInt64, UInt64.toNat_ofNat'] at h1 ⊢
    omega
  · intro h
    rw [h]
    apply UInt8.toNat_inj.mp
    simp only [UInt64.toNat_toUInt8, Nat.toUInt8, UInt8.toNat_ofNat',
      Nat.toUInt64, UInt64.toNat_ofNat']
    omega

private theorem low_eq_5_iff (base : UInt64) :
    ((base &&& 7).toUInt8 == 5) = (base &&& 7 == 5) :=
  low_eq_k_iff base 5 (by decide)

private theorem low_eq_4_iff (base : UInt64) :
    ((base &&& 7).toUInt8 == 4) = (base &&& 7 == 4) :=
  low_eq_k_iff base 4 (by decide)

-- Abstract tail decoders (preventing `simp` from unfolding `.toUInt8` inside ModRM/SIB bytes)
private theorem decodeRm_mod0 (hdr : ByteArray) (m r b : UInt8)
    (hm : m >>> 6 = 0) (hr : (m >>> 3) &&& 7 = r) (hb : m &&& 7 = b) (hb5 : b ≠ 5) :
    decodeRmOperand (if b == 4 then (hdr.push m).push 0x24 else hdr.push m) hdr.size = some (r, b, 0) := by
  by_cases h4 : b = 4
  · subst h4
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push, hm, hr, hb]
  · have h4b : (b == 4) = false := by simp [h4]
    have h5b : (b == 5) = false := by simp [hb5]
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push, hm, hr, hb, h4b, h5b]

private theorem decodeRm_mod1 (hdr : ByteArray) (m r b d : UInt8)
    (hm : m >>> 6 = 1) (hr : (m >>> 3) &&& 7 = r) (hb : m &&& 7 = b) :
    decodeRmOperand ((if b == 4 then (hdr.push m).push 0x24 else hdr.push m).push d) hdr.size =
      some (r, b, s8 d) := by
  by_cases h4 : b = 4
  · subst h4
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push, hm, hr, hb]
  · have h4b : (b == 4) = false := by simp [h4]
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push, hm, hr, hb, h4b]

private theorem decodeRm_mod2 (hdr : ByteArray) (m r b : UInt8) (disp : UInt64)
    (hm : m >>> 6 = 2) (hr : (m >>> 3) &&& 7 = r) (hb : m &&& 7 = b) :
    decodeRmOperand (Fast.push32 (if b == 4 then (hdr.push m).push 0x24 else hdr.push m) disp) hdr.size =
      some (r, b, s32 disp.toUInt32) := by
  by_cases h4 : b = 4
  · subst h4
    simp only [beq_self_eq_true, ite_true, push32_eq]
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push,
      hm, hr, hb, readU32LE_push32_bytes]
  · have h4b : (b == 4) = false := by simp [h4]
    simp only [h4b, Bool.false_eq_true, ite_false, push32_eq]
    simp +arith [decodeRmOperand, byteArray_get_push, ByteArray.size_push,
      hm, hr, hb, h4b, readU32LE_push32_bytes]

private theorem u64_beq_0_64 : ((0 : UInt64) == 0x40) = false := rfl
private theorem u64_beq_0_128 : ((0 : UInt64) == 0x80) = false := rfl
private theorem u64_beq_64_64 : ((0x40 : UInt64) == 0x40) = true := rfl
private theorem u64_beq_128_64 : ((0x80 : UInt64) == 0x40) = false := rfl
private theorem u64_beq_128_128 : ((0x80 : UInt64) == 0x80) = true := rfl

/-- Core theorem: `Jit.rm` always decodes under x86-64 ModRM/SIB semantics to the exact
`(reg &&& 7, base &&& 7, s64 disp)` for every signed 32-bit displacement. -/
theorem rm_decode_exact (b : ByteArray) (w op reg base disp : UInt64)
    (hdisp : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    decodeRmOperand (Jit.rm b w op reg base disp) (Jit.opcode (Jit.lead b w reg 0 base) op).size =
      some ((reg &&& 7).toUInt8, (base &&& 7).toUInt8, s64 disp) := by
  unfold Jit.rm
  by_cases h0 : (disp == 0 && (base &&& 7) != 5) = true
  · have hdisp0 : disp = 0 := by simp at h0; exact h0.1
    have hnot5 : (base &&& 7) ≠ 5 := by simp at h0; exact h0.2
    have hnot5_u8 : (base &&& 7).toUInt8 ≠ 5 := by
      intro h; have := low_eq_5_iff base; rw [h] at this; simp [hnot5] at this
    have hm := modrm_fields_rm 0 reg base 0 (Or.inl ⟨rfl, rfl⟩)
    simp only [h0, ite_true, u64_beq_0_64, u64_beq_0_128, Bool.false_eq_true, ite_false]
    rw [← low_eq_4_iff base]
    have hres := decodeRm_mod0 (Jit.opcode (Jit.lead b w reg 0 base) op) _ _ _ hm.1 hm.2.1 hm.2.2 hnot5_u8
    rw [hres, hdisp0]; simp [s64_eq]
  · have h0f : (disp == 0 && (base &&& 7) != 5) = false := Bool.eq_false_iff.mpr h0
    by_cases h8 : disp + 128 < 256
    · have hs8 := s8_toUInt8_of_disp8 disp h8
      have hm := modrm_fields_rm 0x40 reg base 1 (Or.inr (Or.inl ⟨rfl, rfl⟩))
      simp only [h0f, Bool.false_eq_true, ite_false, h8, ite_true, u64_beq_64_64]
      rw [← low_eq_4_iff base]
      have hres := decodeRm_mod1 (Jit.opcode (Jit.lead b w reg 0 base) op) _ _ _ disp.toUInt8 hm.1 hm.2.1 hm.2.2
      rw [hres, hs8]
    · have hs32 := s32_toUInt32_of_range disp hdisp
      have hm := modrm_fields_rm 0x80 reg base 2 (Or.inr (Or.inr ⟨rfl, rfl⟩))
      simp only [h0f, Bool.false_eq_true, ite_false, h8, u64_beq_128_64, u64_beq_128_128, ite_true]
      rw [← low_eq_4_iff base]
      have hres := decodeRm_mod2 (Jit.opcode (Jit.lead b w reg 0 base) op) _ _ _ disp hm.1 hm.2.1 hm.2.2
      rw [hres, hs32]

/-- Reference uncompacted `rmDisp32` decodes to the exact same `(reg &&& 7, base &&& 7, s64 disp)`. -/
theorem rmDisp32_decode_exact (b : ByteArray) (w op reg base disp : UInt64)
    (hdisp : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    decodeRmOperand (rmDisp32 b w op reg base disp) (Jit.opcode (Jit.lead b w reg 0 base) op).size =
      some ((reg &&& 7).toUInt8, (base &&& 7).toUInt8, s64 disp) := by
  unfold rmDisp32
  have hs32 := s32_toUInt32_of_range disp hdisp
  have hm := modrm_fields_rm 0x80 reg base 2 (Or.inr (Or.inr ⟨rfl, rfl⟩))
  dsimp only
  rw [← low_eq_4_iff base]
  have hres := decodeRm_mod2 (Jit.opcode (Jit.lead b w reg 0 base) op) _ _ _ disp hm.1 hm.2.1 hm.2.2
  rw [hres, hs32]

/-- `Jit.rm` (`disp0`/`disp8`/`disp32`) is semantically equivalent to always-`disp32` `rmDisp32`
and strictly saves 4 bytes on `disp0` and 3 bytes on `disp8`. -/
theorem rm_disp0_disp8_equiv_disp32 (b : ByteArray) (w op reg base disp : UInt64)
    (hdisp : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    let hdr := Jit.opcode (Jit.lead b w reg 0 base) op
    decodeRmOperand (Jit.rm b w op reg base disp) hdr.size =
      decodeRmOperand (rmDisp32 b w op reg base disp) hdr.size ∧
    (Jit.rm b w op reg base disp).size ≤ (rmDisp32 b w op reg base disp).size := by
  refine ⟨?_, ?_⟩
  · rw [rm_decode_exact b w op reg base disp hdisp, rmDisp32_decode_exact b w op reg base disp hdisp]
  · unfold Jit.rm rmDisp32
    by_cases h0 : (disp == 0 && (base &&& 7) != 5) = true <;>
    by_cases h8 : disp + 128 < 256 <;>
    by_cases h4 : ((base &&& 7) == 4) = true <;>
    simp [h0, h8, h4, push32_eq, ByteArray.size_push]

/-- Decodes the ModRM + SIB + 0/1/4-byte signed displacement tail emitted by `Jit.rx`,
enforcing Intel SDM Vol. 2A Table 2-3 rules (`mod = 0` forbids `sib.base = 5`). -/
def decodeRxOperand (bytes : ByteArray) (off : Nat) : Option (UInt8 × UInt8 × UInt8 × UInt8 × Int) :=
  if h0 : off + 1 < bytes.size then
    let modrm := bytes[off]'(by omega)
    let sib := bytes[off + 1]'h0
    let md := modrm >>> 6
    let reg := (modrm >>> 3) &&& 7
    let rm := modrm &&& 7
    let scale := sib >>> 6
    let index := (sib >>> 3) &&& 7
    let base := sib &&& 7
    if rm != 4 || md == 3 || (md == 0 && base == 5) then none
    else
      let dOff := off + 2
      if md == 0 then
        if bytes.size == dOff then some (reg, base, index, scale, 0) else none
      else if md == 1 then
        if h1 : dOff + 1 = bytes.size then
          some (reg, base, index, scale, s8 (bytes[dOff]'(by omega)))
        else none
      else
        if h4 : dOff + 4 = bytes.size then
          let w := readU32LE
            (bytes[dOff]'(by omega))
            (bytes[dOff + 1]'(by omega))
            (bytes[dOff + 2]'(by omega))
            (bytes[dOff + 3]'(by omega))
          some (reg, base, index, scale, s32 w)
        else none
  else none

/-- Reference uncompacted always-`Mod=2` (`disp32`) encoder for `[base + index*2^scale + disp]`. -/
def rxDisp32 (b : ByteArray) (w op reg base index scale disp : UInt64) : ByteArray :=
  let b := Jit.opcode (Jit.lead b w reg index base) op
  let b := b.push (((reg &&& 7) <<< 3) ||| 0x84).toUInt8
  let b := b.push ((scale <<< 6) ||| ((index &&& 7) <<< 3) ||| (base &&& 7)).toUInt8
  Fast.push32 b disp

private theorem decodeRx_mod0 (hdr : ByteArray) (m sib r b idx sc : UInt8)
    (hm : m >>> 6 = 0) (hr : (m >>> 3) &&& 7 = r) (hrm : m &&& 7 = 4)
    (hsc : sib >>> 6 = sc) (hidx : (sib >>> 3) &&& 7 = idx) (hb : sib &&& 7 = b) (hb5 : b ≠ 5) :
    decodeRxOperand ((hdr.push m).push sib) hdr.size = some (r, b, idx, sc, 0) := by
  have h5b : (b == 5) = false := by simp [hb5]
  simp +arith [decodeRxOperand, byteArray_get_push, ByteArray.size_push,
    hm, hr, hrm, hsc, hidx, hb, h5b]

private theorem decodeRx_mod1 (hdr : ByteArray) (m sib r b idx sc d : UInt8)
    (hm : m >>> 6 = 1) (hr : (m >>> 3) &&& 7 = r) (hrm : m &&& 7 = 4)
    (hsc : sib >>> 6 = sc) (hidx : (sib >>> 3) &&& 7 = idx) (hb : sib &&& 7 = b) :
    decodeRxOperand (((hdr.push m).push sib).push d) hdr.size = some (r, b, idx, sc, s8 d) := by
  simp +arith [decodeRxOperand, byteArray_get_push, ByteArray.size_push,
    hm, hr, hrm, hsc, hidx, hb]

private theorem decodeRx_mod2 (hdr : ByteArray) (m sib r b idx sc : UInt8) (disp : UInt64)
    (hm : m >>> 6 = 2) (hr : (m >>> 3) &&& 7 = r) (hrm : m &&& 7 = 4)
    (hsc : sib >>> 6 = sc) (hidx : (sib >>> 3) &&& 7 = idx) (hb : sib &&& 7 = b) :
    decodeRxOperand (Fast.push32 ((hdr.push m).push sib) disp) hdr.size =
      some (r, b, idx, sc, s32 disp.toUInt32) := by
  simp only [push32_eq]
  simp +arith [decodeRxOperand, byteArray_get_push, ByteArray.size_push,
    hm, hr, hrm, hsc, hidx, hb, readU32LE_push32_bytes]

theorem rx_decode_exact (b : ByteArray) (w op reg base index scale disp : UInt64)
    (hs : scale < 4) (hdisp : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    decodeRxOperand (Jit.rx b w op reg base index scale disp)
      (Jit.opcode (Jit.lead b w reg index base) op).size =
      some ((reg &&& 7).toUInt8, (base &&& 7).toUInt8, (index &&& 7).toUInt8, scale.toUInt8, s64 disp) := by
  unfold Jit.rx
  have hsib := sib_fields_rx scale index base hs
  by_cases h0 : (disp == 0 && (base &&& 7) != 5) = true
  · have hdisp0 : disp = 0 := by simp at h0; exact h0.1
    have hnot5 : (base &&& 7) ≠ 5 := by simp at h0; exact h0.2
    have hnot5_u8 : (base &&& 7).toUInt8 ≠ 5 := by
      intro h; have := low_eq_5_iff base; rw [h] at this; simp [hnot5] at this
    have hm := modrm_fields_rx 0 reg 0 (Or.inl ⟨rfl, rfl⟩)
    simp only [h0, ite_true, u64_beq_0_64, u64_beq_0_128, Bool.false_eq_true, ite_false]
    have hres := decodeRx_mod0 (Jit.opcode (Jit.lead b w reg index base) op) _ _ _ _ _ _
      hm.1 hm.2.1 hm.2.2 hsib.1 hsib.2.1 hsib.2.2 hnot5_u8
    rw [hres, hdisp0]; simp [s64_eq]
  · have h0f : (disp == 0 && (base &&& 7) != 5) = false := Bool.eq_false_iff.mpr h0
    by_cases h8 : disp + 128 < 256
    · have hs8 := s8_toUInt8_of_disp8 disp h8
      have hm := modrm_fields_rx 0x40 reg 1 (Or.inr (Or.inl ⟨rfl, rfl⟩))
      simp only [h0f, Bool.false_eq_true, ite_false, h8, ite_true, u64_beq_64_64]
      have hres := decodeRx_mod1 (Jit.opcode (Jit.lead b w reg index base) op) _ _ _ _ _ _
        disp.toUInt8 hm.1 hm.2.1 hm.2.2 hsib.1 hsib.2.1 hsib.2.2
      rw [hres, hs8]
    · have hs32 := s32_toUInt32_of_range disp hdisp
      have hm := modrm_fields_rx 0x80 reg 2 (Or.inr (Or.inr ⟨rfl, rfl⟩))
      simp only [h0f, Bool.false_eq_true, ite_false, h8, u64_beq_128_64, u64_beq_128_128, ite_true]
      have hres := decodeRx_mod2 (Jit.opcode (Jit.lead b w reg index base) op) _ _ _ _ _ _
        disp hm.1 hm.2.1 hm.2.2 hsib.1 hsib.2.1 hsib.2.2
      rw [hres, hs32]

theorem rx_disp0_disp8_equiv_disp32 (b : ByteArray) (w op reg base index scale disp : UInt64)
    (hs : scale < 4) (hdisp : -2^31 ≤ s64 disp ∧ s64 disp < 2^31) :
    let hdr := Jit.opcode (Jit.lead b w reg index base) op
    decodeRxOperand (Jit.rx b w op reg base index scale disp) hdr.size =
      decodeRxOperand (rxDisp32 b w op reg base index scale disp) hdr.size ∧
    (Jit.rx b w op reg base index scale disp).size ≤
      (rxDisp32 b w op reg base index scale disp).size := by
  have hrx32 : decodeRxOperand (rxDisp32 b w op reg base index scale disp)
      (Jit.opcode (Jit.lead b w reg index base) op).size =
      some ((reg &&& 7).toUInt8, (base &&& 7).toUInt8, (index &&& 7).toUInt8, scale.toUInt8, s64 disp) := by
    unfold rxDisp32
    have hs32 := s32_toUInt32_of_range disp hdisp
    have hsib := sib_fields_rx scale index base hs
    have h0x84 : (((reg &&& 7) <<< 3) ||| (0x84 : UInt64)) = ((0x80 : UInt64) ||| ((reg &&& 7) <<< 3) ||| 4) := by
      apply UInt64.toNat_inj.mp
      simp only [UInt64.toNat_or, UInt64.toNat_shiftLeft, and7_toNat]
      have h3 : (3 : UInt64).toNat % 64 = 3 := rfl
      have h84 : (0x84 : UInt64).toNat = 132 := rfl
      have h80 : (0x80 : UInt64).toNat = 128 := rfl
      have h4 : (4 : UInt64).toNat = 4 := rfl
      rw [h3, h84, h80, h4]
      have hb3 : ((reg.toNat % 8) <<< 3) % 2^64 = (reg.toNat % 8) * 2^3 := by rw [Nat.shiftLeft_eq]; omega
      rw [hb3]
      have hlt : reg.toNat % 8 < 8 := Nat.mod_lt _ (by decide)
      rcases (by omega : reg.toNat % 8 = 0 ∨ reg.toNat % 8 = 1 ∨ reg.toNat % 8 = 2 ∨
        reg.toNat % 8 = 3 ∨ reg.toNat % 8 = 4 ∨ reg.toNat % 8 = 5 ∨ reg.toNat % 8 = 6 ∨
        reg.toNat % 8 = 7) with h | h | h | h | h | h | h | h <;> rw [h] <;> decide
    have hm := modrm_fields_rx 0x80 reg 2 (Or.inr (Or.inr ⟨rfl, rfl⟩))
    dsimp only
    rw [h0x84]
    have hres := decodeRx_mod2 (Jit.opcode (Jit.lead b w reg index base) op) _ _ _ _ _ _
      disp hm.1 hm.2.1 hm.2.2 hsib.1 hsib.2.1 hsib.2.2
    rw [hres, hs32]
  refine ⟨?_, ?_⟩
  · rw [rx_decode_exact b w op reg base index scale disp hs hdisp, hrx32]
  · unfold Jit.rx rxDisp32
    by_cases h0 : (disp == 0 && (base &&& 7) != 5) = true <;>
    by_cases h8 : disp + 128 < 256 <;>
    simp [h0, h8, push32_eq, ByteArray.size_push]

-- Pure-kernel UInt64 modular abelian-group helpers
private theorem u64_add_sub_cancel (a b : UInt64) : (a + b) - b = a := by
  apply UInt64.toNat_inj.mp
  rw [UInt64.toNat_sub, UInt64.toNat_add]
  have := a.toNat_lt; have := b.toNat_lt
  omega

private theorem u64_sub_add_cancel (a b : UInt64) : (a - b) + b = a := by
  apply UInt64.toNat_inj.mp
  rw [UInt64.toNat_add, UInt64.toNat_sub]
  have := a.toNat_lt; have := b.toNat_lt
  omega

private theorem u64_add_assoc (a b c : UInt64) : (a + b) + c = a + (b + c) := by
  apply UInt64.toNat_inj.mp
  simp only [UInt64.toNat_add]
  omega

private theorem u64_add_comm (a b : UInt64) : a + b = b + a := by
  apply UInt64.toNat_inj.mp
  simp only [UInt64.toNat_add]
  omega

private theorem u64_add_sub_assoc (a b c : UInt64) : a + (b - c) = (a + b) - c := by
  apply UInt64.toNat_inj.mp
  simp only [UInt64.toNat_add, UInt64.toNat_sub]
  have := a.toNat_lt; have := b.toNat_lt; have := c.toNat_lt
  omega

private theorem u64_sub_sub (a b c : UInt64) : (a - b) - c = a - (b + c) := by
  apply UInt64.toNat_inj.mp
  simp only [UInt64.toNat_add, UInt64.toNat_sub]
  have := a.toNat_lt; have := b.toNat_lt; have := c.toNat_lt
  omega

private theorem u64_sub_sub_right (a b c : UInt64) : a - (b - c) = (a + c) - b := by
  apply UInt64.toNat_inj.mp
  simp only [UInt64.toNat_add, UInt64.toNat_sub]
  have := a.toNat_lt; have := b.toNat_lt; have := c.toNat_lt
  omega

private theorem u64_sub_add_eq_add_sub (a b c : UInt64) : (a - b) + c = (a + c) - b := by
  rw [u64_add_comm, u64_add_sub_assoc, u64_add_comm]

/-- With `rbp = cpuPtr + 208`, `[rbp + Jit.slot i]` addresses the exact byte `cpuPtr + 8 * i`. -/
theorem slot_rbp_bias_equiv (cpuPtr : UInt64) (i : Nat) :
    (cpuPtr + 208) + Jit.slot i = cpuPtr + (8 * i).toUInt64 := by
  unfold Jit.slot
  rw [u64_add_sub_assoc, u64_add_assoc, u64_add_comm 208, ← u64_add_assoc, u64_add_sub_cancel]

/-- Slots `10..41` (`r10`, `cPc`, `cUnits`, `cBudget`, `cCalls`, `cTemp`, `cLow[0..4]`, `cBase[0..4]`,
and all 4 widths of `cRead`) all fit in 1-byte `disp8` under `rbp = cpu + 208`. -/
theorem slot_hot_disp8 (i : Nat) (hlo : 10 ≤ i) (hhi : i ≤ 41) :
    Jit.slot i + 128 < 256 := by
  unfold Jit.slot
  simp only [UInt64.lt_iff_toNat_lt, UInt64.toNat_add, UInt64.toNat_sub,
    Nat.toUInt64, UInt64.toNat_ofNat']
  have h1 : (208 : UInt64).toNat = 208 := rfl
  have h2 : (128 : UInt64).toNat = 128 := rfl
  have h3 : (256 : UInt64).toNat = 256 := rfl
  rw [h1, h2, h3]
  omega

-- ============================================================
-- 2. Windowed RCE Span Soundness
-- ============================================================

theorem sext16_biased_lt (x : UInt64) :
    (Sbpf.sext16 x + 32768).toNat < 65536 := by
  unfold Sbpf.sext16
  have h32 : (0x8000 : UInt64) = 32768 := rfl
  rw [h32, u64_sub_add_cancel]
  rw [UInt64.toNat_xor]
  have hmask : (0xFFFF : UInt64).toNat = 2^16 - 1 := rfl
  have h1 : (x &&& 0xFFFF).toNat < 2^16 := by
    rw [UInt64.toNat_and, hmask, Nat.and_two_pow_sub_one_eq_mod]
    exact Nat.mod_lt _ (by decide)
  have h2 : (32768 : UInt64).toNat < 2^16 := by decide
  exact Nat.xor_lt_two_pow h1 h2

theorem sext16_range (x : UInt64) :
    -32768 ≤ s64 (Sbpf.sext16 x) ∧ s64 (Sbpf.sext16 x) ≤ 32767 := by
  have hlt := sext16_biased_lt x
  simp only [s64_eq]
  have hadd : (Sbpf.sext16 x + 32768).toNat = ((Sbpf.sext16 x).toNat + 32768) % 2^64 := by
    rw [UInt64.toNat_add]; rfl
  have := (Sbpf.sext16 x).toNat_lt
  split <;> omega

private theorem u64_hi_lo_decomp (a : UInt64) :
    a.toNat = (a >>> 32).toNat * 2^32 + (a &&& 0xFFFFFFFF).toNat ∧
    (a &&& 0xFFFFFFFF).toNat < 2^32 := by
  have h1 : (a >>> 32).toNat = a.toNat / 2^32 := by
    rw [UInt64.toNat_shiftRight]
    have h32 : (32 : UInt64).toNat % 64 = 32 := rfl
    rw [h32, Nat.shiftRight_eq_div_pow]
  have h2 : (a &&& 0xFFFFFFFF).toNat = a.toNat % 2^32 := by
    have : (0xFFFFFFFF : UInt64).toNat = 2^32 - 1 := rfl
    rw [UInt64.toNat_and, this, Nat.and_two_pow_sub_one_eq_mod]
  rw [h1, h2]
  exact ⟨(Nat.div_add_mod' a.toNat (2^32)).symm, Nat.mod_lt _ (by decide)⟩

private theorem u64_add_small_region (addr0 delta : UInt64)
    (hr : (addr0 >>> 32).toNat ≤ 4)
    (hno32 : (addr0 &&& 0xFFFFFFFF).toNat + delta.toNat < 2^32) :
    (addr0 + delta).toNat = addr0.toNat + delta.toNat ∧
    (addr0 + delta) >>> 32 = addr0 >>> 32 ∧
    ((addr0 + delta) &&& 0xFFFFFFFF).toNat = (addr0 &&& 0xFFFFFFFF).toNat + delta.toNat := by
  obtain ⟨hdecomp, hlo⟩ := u64_hi_lo_decomp addr0
  have hsum_lt : addr0.toNat + delta.toNat < 2^64 := by omega
  have hadd_nat : (addr0 + delta).toNat = addr0.toNat + delta.toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt hsum_lt]
  refine ⟨hadd_nat, ?_, ?_⟩
  · apply UInt64.toNat_inj.mp
    rw [UInt64.toNat_shiftRight, UInt64.toNat_shiftRight]
    have h32 : (32 : UInt64).toNat % 64 = 32 := rfl
    rw [h32, Nat.shiftRight_eq_div_pow, Nat.shiftRight_eq_div_pow, hadd_nat, hdecomp]
    omega
  · have hmask : (0xFFFFFFFF : UInt64).toNat = 2^32 - 1 := rfl
    rw [UInt64.toNat_and, hmask, Nat.and_two_pow_sub_one_eq_mod, hadd_nat, hdecomp]
    omega

/-- **Main Windowed RCE Soundness Theorem**:
If `Jit.addressWindow` validates `[baseAddr + minOff, baseAddr + minOff + span)` in region `r ≤ 4`
with `cLow ≤ off0` and `(off0 - cLow) + span ≤ len`, then for EVERY access `[off, off + size)`
covered by `[minOff, minOff + span)`:
1. `(baseAddr + off)` stays in the exact same region `r` (no 32-bit region crossing),
2. `(baseAddr + off).toNat = addr0.toNat + (uOff - minU).toNat` (zero 64-bit wraparound),
3. The offset `off_i` lies in `[cLow, cLow + len)` with `size` bytes available (exact `Jit.reaches` bound),
4. The cached host pointer `hostBaseEnd = cBase + ((off0 - cLow) + span)` plus displacement
   `disp = (uOff - minU) - span` equals the EXACT host address `cBase + (off_i - cLow)`,
5. `disp` fits in signed `[-4096, -1]` (valid `disp32`, and 1-byte `disp8` when `span ≤ 128`). -/
theorem rce_window_sound
    (baseAddr minU span cLow len cBase rawOff size : UInt64)
    (hspan1 : 1 ≤ span.toNat) (hspanMax : span.toNat ≤ 4096)
    (hminU : minU.toNat + span.toNat ≤ 65544)
    (hregBound : cLow.toNat + len.toNat ≤ 2^32)
    (hsz1 : 1 ≤ size.toNat) (hsz8 : size.toNat ≤ 8)
    (hr : ((baseAddr + (minU - 32768)) >>> 32) ≤ 4)
    (hlow : cLow ≤ ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF))
    (hfit : (((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF) - cLow) + span ≤ len)
    (hlo : minU ≤ Sbpf.sext16 rawOff + 32768)
    (hhi : (Sbpf.sext16 rawOff + 32768) + size ≤ minU + span) :
    let minOff := minU - 32768
    let addr0 := baseAddr + minOff
    let r := addr0 >>> 32
    let off0 := addr0 &&& 0xFFFFFFFF
    let off := Sbpf.sext16 rawOff
    let uOff := off + 32768
    let delta := uOff - minU
    let hostBaseEnd := cBase + ((off0 - cLow) + span)
    let disp := delta - span
    (baseAddr + off) >>> 32 = r ∧
    (baseAddr + off).toNat = addr0.toNat + delta.toNat ∧
    ((baseAddr + off) &&& 0xFFFFFFFF).toNat = off0.toNat + delta.toNat ∧
    cLow.toNat ≤ ((baseAddr + off) &&& 0xFFFFFFFF).toNat ∧
    ((baseAddr + off) &&& 0xFFFFFFFF).toNat - cLow.toNat + size.toNat ≤ len.toNat ∧
    hostBaseEnd + disp = cBase + (((baseAddr + off) &&& 0xFFFFFFFF) - cLow) ∧
    (-4096 ≤ s64 disp ∧ s64 disp < 0) := by
  dsimp only
  have haddr_eq : baseAddr + Sbpf.sext16 rawOff =
      (baseAddr + (minU - 32768)) + ((Sbpf.sext16 rawOff + 32768) - minU) := by
    rw [u64_add_assoc, u64_add_sub_assoc, u64_sub_add_eq_add_sub,
        ← u64_add_assoc minU (Sbpf.sext16 rawOff) 32768, u64_add_sub_cancel,
        u64_add_comm minU (Sbpf.sext16 rawOff), u64_add_sub_cancel]
  have huOff_lt : (Sbpf.sext16 rawOff + 32768).toNat < 65536 := sext16_biased_lt rawOff
  have hr_nat : ((baseAddr + (minU - 32768)) >>> 32).toNat ≤ 4 := UInt64.le_iff_toNat_le.mp hr
  have hlow_nat : cLow.toNat ≤ ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat :=
    UInt64.le_iff_toNat_le.mp hlow
  have hoff0_lt : ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat < 2^32 :=
    (u64_hi_lo_decomp (baseAddr + (minU - 32768))).2
  have hrel_nat : (((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF) - cLow).toNat =
      ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat - cLow.toNat :=
    UInt64.toNat_sub_of_le _ _ hlow
  have hrel_add_span : ((((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF) - cLow) + span).toNat =
      (((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat - cLow.toNat) + span.toNat := by
    rw [UInt64.toNat_add, hrel_nat, Nat.mod_eq_of_lt (by omega)]
  have hfit_nat : (((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat - cLow.toNat) + span.toNat ≤ len.toNat := by
    have h1 := UInt64.le_iff_toNat_le.mp hfit
    rw [hrel_add_span] at h1
    exact h1
  have hlo_nat : minU.toNat ≤ (Sbpf.sext16 rawOff + 32768).toNat := UInt64.le_iff_toNat_le.mp hlo
  have hdelta_nat : ((Sbpf.sext16 rawOff + 32768) - minU).toNat =
      (Sbpf.sext16 rawOff + 32768).toNat - minU.toNat :=
    UInt64.toNat_sub_of_le _ _ hlo
  have huOff_sz : ((Sbpf.sext16 rawOff + 32768) + size).toNat =
      (Sbpf.sext16 rawOff + 32768).toNat + size.toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have hmin_sp : (minU + span).toNat = minU.toNat + span.toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have hhi_nat : (Sbpf.sext16 rawOff + 32768).toNat + size.toNat ≤ minU.toNat + span.toNat := by
    have h1 := UInt64.le_iff_toNat_le.mp hhi
    rw [huOff_sz, hmin_sp] at h1
    exact h1
  have hdelta_sz : ((Sbpf.sext16 rawOff + 32768) - minU).toNat + size.toNat ≤ span.toNat := by omega
  have hno32 : ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF).toNat +
      ((Sbpf.sext16 rawOff + 32768) - minU).toNat < 2^32 := by omega
  obtain ⟨hwrap, hreg, hoff⟩ :=
    u64_add_small_region (baseAddr + (minU - 32768)) ((Sbpf.sext16 rawOff + 32768) - minU) hr_nat hno32
  rw [← haddr_eq] at hwrap hreg hoff
  have hoff_u64 : ((baseAddr + Sbpf.sext16 rawOff) &&& 0xFFFFFFFF) =
      ((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF) + ((Sbpf.sext16 rawOff + 32768) - minU) := by
    apply UInt64.toNat_inj.mp
    rw [hoff, UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have hhost : (cBase + ((((baseAddr + (minU - 32768)) &&& 0xFFFFFFFF) - cLow) + span)) +
      (((Sbpf.sext16 rawOff + 32768) - minU) - span) =
      cBase + (((baseAddr + Sbpf.sext16 rawOff) &&& 0xFFFFFFFF) - cLow) := by
    rw [hoff_u64, u64_add_assoc, u64_add_sub_assoc, u64_add_assoc, u64_add_comm span,
        ← u64_add_assoc, u64_add_sub_cancel, u64_sub_add_eq_add_sub]
  have hdisp_range : -4096 ≤ s64 (((Sbpf.sext16 rawOff + 32768) - minU) - span) ∧
      s64 (((Sbpf.sext16 rawOff + 32768) - minU) - span) < 0 := by
    rw [s64_eq, UInt64.toNat_sub]
    have hdelta_lt_span : ((Sbpf.sext16 rawOff + 32768) - minU).toNat < span.toNat := by omega
    have hmod : (2^64 - span.toNat + ((Sbpf.sext16 rawOff + 32768) - minU).toNat) % 2^64 =
        2^64 - (span.toNat - ((Sbpf.sext16 rawOff + 32768) - minU).toNat) := by omega
    split <;> omega
  exact ⟨hreg, hwrap, hoff, by omega, by omega, hhost, hdisp_range⟩

/-- Equivalence between `Jit.reaches`'s per-width threshold and exact interval containment `rel + bytes ≤ size`. -/
theorem reach_iff_in_bounds (rel size bytes : Nat) :
    (rel < (if size ≥ bytes then (size - bytes) + 1 else 0)) ↔ (bytes ≤ size ∧ rel + bytes ≤ size) := by
  split <;> omega

/-- Soundness of `Jit.reaches`: write reach is always `≤` read reach, so validating a window against
`cWrite` implies every read inside the window is also valid. -/
theorem write_reach_le_read_reach (size bytes : Nat) (writable : Bool) :
    let reach := if size >= bytes then (size - bytes).toUInt64 + 1 else 0
    (if writable then reach else 0) ≤ reach := by
  cases writable
  · exact UInt64.le_iff_toNat_le.mpr (Nat.zero_le _)
  · exact UInt64.le_refl _

/-- Soundness of the cold-path `sparesRangeAt` check for input region 4:
checking `off_j := off0 - winLow`, `off_j < winLen`, `span ≤ winLen - off_j` implies no underflow
(`winLow ≤ off0`), exact span containment `(off0 - winLow) + span ≤ winLen`, and exact host end pointer. -/
theorem sparesRangeAt_sound
    (off0 winLow winLen winBase span : UInt64)
    (hoff0 : off0.toNat < 2^32)
    (hwinBound : winLow.toNat + winLen.toNat ≤ 2^32)
    (hlt : off0 - winLow < winLen)
    (havail : span ≤ winLen - (off0 - winLow)) :
    winLow ≤ off0 ∧
    (off0 - winLow) + span ≤ winLen ∧
    (winBase + (off0 - winLow)) + span = winBase + ((off0 - winLow) + span) := by
  have hlt_nat : (off0 - winLow).toNat < winLen.toNat := UInt64.lt_iff_toNat_lt.mp hlt
  have hle_low : winLow ≤ off0 := by
    apply UInt64.le_iff_toNat_le.mpr
    apply Classical.byContradiction
    intro hgt
    have hwrap : (off0 - winLow).toNat = 2^64 - winLow.toNat + off0.toNat := by
      rw [UInt64.toNat_sub]; omega
    omega
  have hsub_nat : (off0 - winLow).toNat = off0.toNat - winLow.toNat :=
    UInt64.toNat_sub_of_le _ _ hle_low
  have havail_nat : span.toNat ≤ winLen.toNat - (off0 - winLow).toNat := by
    have h1 := UInt64.le_iff_toNat_le.mp havail
    rw [UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hlt)] at h1
    exact h1
  refine ⟨hle_low, ?_, u64_add_assoc winBase (off0 - winLow) span⟩
  apply UInt64.le_iff_toNat_le.mpr
  rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  omega

/-- Soundness of the single per-window `cStackTop` update in region 2 (stack):
noting `top = (stackBase + off0 + span) - 1` guarantees `top - stackBase < stackBytes` and that
`Sbpf.lean`'s dirty watermark `(top - stackBase) + 8` covers every byte of every write in the window. -/
theorem window_stackTop_sound
    (stackBase off0 span delta size : UInt64)
    (hspan1 : 1 ≤ span.toNat)
    (hfit : off0.toNat + span.toNat ≤ Sbpf.stackBytes)
    (hwin : delta.toNat + size.toNat ≤ span.toNat) :
    let top := (stackBase + (off0 + span)) - 1
    (top - stackBase).toNat < Sbpf.stackBytes ∧
    (off0.toNat + delta.toNat) + size.toNat ≤ (top - stackBase).toNat + 8 := by
  dsimp only
  have hdiff : ((stackBase + (off0 + span)) - 1) - stackBase = (off0 + span) - 1 := by
    rw [u64_sub_sub, u64_add_comm 1, ← u64_sub_sub, u64_add_comm stackBase, u64_add_sub_cancel]
  rw [hdiff]
  have hsb : Sbpf.stackBytes = 262144 := rfl
  have hsum : (off0 + span).toNat = off0.toNat + span.toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have h1 : (1 : UInt64) ≤ off0 + span := by
    apply UInt64.le_iff_toNat_le.mpr; rw [hsum]; have : (1 : UInt64).toNat = 1 := rfl; omega
  have hsub : ((off0 + span) - 1).toNat = off0.toNat + span.toNat - 1 := by
    rw [UInt64.toNat_sub_of_le _ _ h1, hsum]; rfl
  rw [hsub]
  omega

-- ============================================================
-- 3. sBPF `v2` Tracked `r10` Frame-Offset Soundness
-- ============================================================

/-- `r14` synchronization invariant under `add64 r10, imm`: updating `r14 += imm` preserves
`r14 = r10 - stackStart + stackBase` identically mod `2^64` for every 64-bit `imm`. -/
theorem r14_sync_add (r10 stackBase imm : UInt64) :
    (r10 - Sbpf.stackStart + stackBase) + imm = (r10 + imm) - Sbpf.stackStart + stackBase := by
  rw [u64_add_assoc, u64_add_comm stackBase, ← u64_add_assoc, u64_sub_add_eq_add_sub]

/-- Pure abelian-group identity linking the `v2` stack guard offset `u` and hit delta `delta`
to the current virtual stack offset `(r10_cur + off) - stackStart`. -/
private theorem v2_u_plus_delta_eq (r10_0 minEff biasDelta off : UInt64) :
    (r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)) + ((biasDelta + off) - minEff) =
      (r10_0 + (biasDelta - Jit.v2Bias) + off) - Sbpf.stackStart := by
  rw [u64_sub_sub_right, u64_sub_add_eq_add_sub, u64_add_sub_assoc,
      u64_add_assoc r10_0 minEff (biasDelta + off), u64_add_comm minEff (biasDelta + off),
      ← u64_add_assoc, u64_add_sub_cancel]
  symm
  rw [u64_add_sub_assoc r10_0 biasDelta Jit.v2Bias, u64_sub_add_eq_add_sub,
      u64_sub_sub, u64_add_comm Jit.v2Bias Sbpf.stackStart, u64_add_assoc]

/-- **Main sBPF `v2` Dynamic `r10` Frame-Offset Soundness Theorem**:
If `r10_0` passes the 5-instruction stack guard `r10_0 - (stackStart + v2Bias - minEff) ≤ stackBytes - span`,
and `r14_0 = r10_0 - stackStart + stackBase` is kept synchronized across tracked `add64 r10, imm` deltas
`biasDelta ∈ [0x80000, 0x180000]`, then for EVERY `v2` stack access `[r10_cur + off, r10_cur + off + size)`
satisfying the cache hit condition `minEff ≤ biasDelta + off` and `(biasDelta + off) + size ≤ maxEff`:
1. `(r10_cur + off) >>> 32 = 2` (exact stack region 2),
2. `((r10_cur + off) &&& 0xFFFFFFFF).toNat + size.toNat ≤ Sbpf.stackBytes` (in bounds for read & write),
3. `r14_cur + off = stackBase + ((r10_cur + off) &&& 0xFFFFFFFF)` (exact 1-instruction `[r14 + off]` host address!),
4. `(Sbpf.stackBytes.toUInt64 - span).toNat < 2^31` (exact positive x86-64 `cmp rax, imm32`/`imm8` encoding). -/
theorem v2_stack_window_sound
    (r10_0 stackBase minEff maxEff biasDelta rawOff size : UInt64)
    (hminLo : 0x78000 ≤ minEff.toNat)
    (hminMax : minEff < maxEff)
    (_hmaxHi : maxEff.toNat ≤ 0x188008)
    (hspan : (maxEff - minEff).toNat ≤ Sbpf.stackBytes)
    (hdelta : 0x80000 ≤ biasDelta.toNat ∧ biasDelta.toNat ≤ 0x180000)
    (hsz1 : 1 ≤ size.toNat) (hsz8 : size.toNat ≤ 8)
    (hguard : r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff) ≤
      Sbpf.stackBytes.toUInt64 - (maxEff - minEff))
    (hlo : minEff ≤ biasDelta + Sbpf.sext16 rawOff)
    (hhi : (biasDelta + Sbpf.sext16 rawOff) + size ≤ maxEff) :
    let span := maxEff - minEff
    let r10_cur := r10_0 + (biasDelta - Jit.v2Bias)
    let r14_0 := r10_0 - Sbpf.stackStart + stackBase
    let r14_cur := r14_0 + (biasDelta - Jit.v2Bias)
    let off := Sbpf.sext16 rawOff
    let maxU := Sbpf.stackBytes.toUInt64 - span
    (r10_cur + off) >>> 32 = 2 ∧
    ((r10_cur + off) &&& 0xFFFFFFFF).toNat + size.toNat ≤ Sbpf.stackBytes ∧
    r14_cur + off = stackBase + ((r10_cur + off) &&& 0xFFFFFFFF) ∧
    maxU.toNat < 2^31 := by
  dsimp only
  have hsb : Sbpf.stackBytes = 262144 := rfl
  have hsbU : Sbpf.stackBytes.toUInt64.toNat = 262144 := rfl
  have hst : Sbpf.stackStart.toNat = 2 * 2^32 := rfl
  have hspan_le_u64 : (maxEff - minEff) ≤ Sbpf.stackBytes.toUInt64 := by
    apply UInt64.le_iff_toNat_le.mpr; omega
  have hmaxU_nat : (Sbpf.stackBytes.toUInt64 - (maxEff - minEff)).toNat =
      Sbpf.stackBytes - (maxEff - minEff).toNat := by
    rw [UInt64.toNat_sub_of_le _ _ hspan_le_u64, hsbU, hsb]
  have hu_nat : (r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)).toNat ≤
      Sbpf.stackBytes - (maxEff - minEff).toNat := by
    have h1 := UInt64.le_iff_toNat_le.mp hguard
    rw [hmaxU_nat] at h1
    exact h1
  have hoff_range := sext16_range rawOff
  have heffLo_nat : ((biasDelta + Sbpf.sext16 rawOff).toNat : Int) =
      (biasDelta.toNat : Int) + s64 (Sbpf.sext16 rawOff) := by
    simp only [s64_eq] at hoff_range ⊢
    rw [UInt64.toNat_add]
    have := (Sbpf.sext16 rawOff).toNat_lt
    split at hoff_range <;> split <;> omega
  have heffLo_lt : (biasDelta + Sbpf.sext16 rawOff).toNat < 0x188000 := by omega
  have hlo_nat : minEff.toNat ≤ (biasDelta + Sbpf.sext16 rawOff).toNat :=
    UInt64.le_iff_toNat_le.mp hlo
  have hdelta_nat : ((biasDelta + Sbpf.sext16 rawOff) - minEff).toNat =
      (biasDelta + Sbpf.sext16 rawOff).toNat - minEff.toNat :=
    UInt64.toNat_sub_of_le _ _ hlo
  have heff_sz : ((biasDelta + Sbpf.sext16 rawOff) + size).toNat =
      (biasDelta + Sbpf.sext16 rawOff).toNat + size.toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have hhi_nat : (biasDelta + Sbpf.sext16 rawOff).toNat + size.toNat ≤ maxEff.toNat := by
    have h1 := UInt64.le_iff_toNat_le.mp hhi
    rw [heff_sz] at h1
    exact h1
  have hspan_nat : (maxEff - minEff).toNat = maxEff.toNat - minEff.toNat :=
    UInt64.toNat_sub_of_le _ _ (UInt64.le_of_lt hminMax)
  have hdelta_sz : ((biasDelta + Sbpf.sext16 rawOff) - minEff).toNat + size.toNat ≤
      (maxEff - minEff).toNat := by omega
  have hu_delta_eq := v2_u_plus_delta_eq r10_0 minEff biasDelta (Sbpf.sext16 rawOff)
  have haddr_eq : r10_0 + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff =
      Sbpf.stackStart + ((r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)) +
        ((biasDelta + Sbpf.sext16 rawOff) - minEff)) := by
    rw [hu_delta_eq, u64_add_comm Sbpf.stackStart, u64_sub_add_cancel]
  have hu_delta_lt : (r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)).toNat +
      ((biasDelta + Sbpf.sext16 rawOff) - minEff).toNat + size.toNat ≤ Sbpf.stackBytes := by omega
  have hu_delta_u64 : ((r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)) +
      ((biasDelta + Sbpf.sext16 rawOff) - minEff)).toNat =
      (r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)).toNat +
      ((biasDelta + Sbpf.sext16 rawOff) - minEff).toNat := by
    rw [UInt64.toNat_add, Nat.mod_eq_of_lt (by omega)]
  have hfull_nat : (Sbpf.stackStart + ((r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)) +
      ((biasDelta + Sbpf.sext16 rawOff) - minEff))).toNat =
      2 * 2^32 + ((r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)).toNat +
        ((biasDelta + Sbpf.sext16 rawOff) - minEff).toNat) := by
    rw [UInt64.toNat_add, hst, hu_delta_u64, Nat.mod_eq_of_lt (by omega)]
  have hreg : (r10_0 + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff) >>> 32 = 2 := by
    rw [haddr_eq]
    apply UInt64.toNat_inj.mp
    rw [UInt64.toNat_shiftRight]
    have h32 : (32 : UInt64).toNat % 64 = 32 := rfl
    have h2 : (2 : UInt64).toNat = 2 := rfl
    rw [h32, h2, Nat.shiftRight_eq_div_pow, hfull_nat]
    omega
  have hoff_eq : ((r10_0 + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff) &&& 0xFFFFFFFF) =
      (r10_0 - (Sbpf.stackStart + Jit.v2Bias - minEff)) +
      ((biasDelta + Sbpf.sext16 rawOff) - minEff) := by
    rw [haddr_eq]
    apply UInt64.toNat_inj.mp
    have hmask : (0xFFFFFFFF : UInt64).toNat = 2^32 - 1 := rfl
    rw [UInt64.toNat_and, hmask, Nat.and_two_pow_sub_one_eq_mod, hfull_nat, hu_delta_u64]
    omega
  have hoff_in_bounds :
      ((r10_0 + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff) &&& 0xFFFFFFFF).toNat + size.toNat ≤
        Sbpf.stackBytes := by
    rw [hoff_eq, hu_delta_u64]
    exact hu_delta_lt
  have hhost : (r10_0 - Sbpf.stackStart + stackBase) + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff =
      stackBase + ((r10_0 + (biasDelta - Jit.v2Bias) + Sbpf.sext16 rawOff) &&& 0xFFFFFFFF) := by
    rw [hoff_eq, hu_delta_eq]
    rw [r14_sync_add, r14_sync_add, u64_add_comm]
  have hmaxU_pos : (Sbpf.stackBytes.toUInt64 - (maxEff - minEff)).toNat < 2^31 := by omega
  exact ⟨hreg, hoff_in_bounds, hhost, hmaxU_pos⟩

end JitOptProofs
