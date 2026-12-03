package codepage

import (
	"encoding/hex"
	"testing"
)

func h(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The byte strings are what an IBM i 7.5 host with a Japanese primary language sent to a
// 5250 session (a prefecture name in Kanji and in half-width Katakana).
func TestDecodeMixedJapanese(t *testing.T) {
	kanji := h(t, "0e4644457245520f")
	for _, ccsid := range []uint16{930, 5026, 939, 5035, 1399} {
		got, ok := Decode(kanji, ccsid)
		if !ok || got != "静岡県" {
			t.Errorf("CCSID %d: %q %v, want 静岡県", ccsid, got, ok)
		}
	}
	got, ok := Decode(h(t, "8d8ebe858689bd40c1c2f1"), 5026)
	if !ok || got != "ｼｽﾞｵｶｹﾝ AB1" {
		t.Errorf("5026 single-byte part: %q %v", got, ok)
	}
	// 939 and 5035 keep the Latin lower-case letters where 037 has them.
	got, _ = Decode(h(t, "8182830e46440f84"), 5035)
	if got != "abc静d" {
		t.Errorf("5035 mixed: %q", got)
	}
}

func TestDecodeDoubleByteOnly(t *testing.T) {
	got, ok := Decode(h(t, "464445724040"), 300)
	if !ok || got != "静岡　" {
		t.Errorf("300: %q %v", got, ok)
	}
}

func TestDecodeBrokenInput(t *testing.T) {
	// No closing shift-in, an odd byte, and a pair the page does not assign.
	got, _ := Decode(h(t, "c10e464445"), 930)
	if got != "A静�" {
		t.Errorf("odd byte: %q", got)
	}
	got, _ = Decode(h(t, "0e41400f"), 930)
	if got != "�" {
		t.Errorf("unassigned pair: %q", got)
	}
	if _, ok := Decode([]byte{0xC1}, 12345); ok {
		t.Error("an unknown CCSID must report false")
	}
}

func TestDecodeSingleByte(t *testing.T) {
	// X'4A' is a cent sign on 037 and an A umlaut on 273 (Germany).
	if got, _ := Decode([]byte{0x4A, 0xC1}, 273); got != "ÄA" {
		t.Errorf("273: %q", got)
	}
	if got, _ := Decode([]byte{0x4A, 0xC1}, 37); got != "¢A" {
		t.Errorf("37: %q", got)
	}
}

func TestKnown(t *testing.T) {
	for _, id := range []uint16{37, 273, 290, 1027, 930, 939, 1399, 5026, 5035, 933, 1364, 935, 1388, 937, 1371, 300, 16684, 834, 835, 837} {
		if !Known(id) {
			t.Errorf("CCSID %d should be known", id)
		}
	}
	if Known(65535) || Known(1208) {
		t.Error("65535 and 1208 are not table pages")
	}
}
