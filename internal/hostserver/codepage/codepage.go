// Package codepage decodes host text of the EBCDIC code pages the terminal offers: the
// single-byte pages and the mixed (single-byte plus double-byte) pages of Japanese, Korean and
// Chinese systems. The tables are the terminal's own, written to tables.bin by
// scripts/gen-go-codepages.mjs, so a column shows the same characters in the SQL results as on
// the 5250 screen.
package codepage

import (
	_ "embed"
	"encoding/binary"
	"strings"
	"sync"
)

//go:embed tables.bin
var raw []byte

const (
	shiftOut = 0x0E // the bytes after it are double-byte characters
	shiftIn  = 0x0F // back to single-byte characters
	none     = 0xFFFF
	trails   = 191 // trail bytes X'40'-X'FE'
)

type mixed struct {
	single []uint16
	double map[byte][]uint16
	beyond map[uint16]rune // characters beyond U+FFFF, by lead*256+trail
}

var (
	once    sync.Once
	singles map[uint16][]uint16
	mixeds  map[uint16]*mixed
)

// The CCSIDs that name the same tables: the mixed CCSIDs of a page, and the double-byte-only
// CCSIDs (GRAPHIC columns) with the mixed page whose double-byte part they are.
var (
	mixedAlias = map[uint16]uint16{5026: 930, 5035: 939}
	pureDouble = map[uint16]uint16{300: 930, 16684: 1399, 834: 933, 4930: 1364, 835: 937, 837: 935, 4933: 1388}
)

func load() {
	singles = map[uint16][]uint16{}
	mixeds = map[uint16]*mixed{}
	d := raw
	if len(d) < 7 || string(d[:5]) != "TNCP1" {
		return
	}
	pos := 5
	u16 := func() uint16 {
		if pos+2 > len(d) {
			pos = len(d) + 1
			return 0
		}
		v := binary.BigEndian.Uint16(d[pos:])
		pos += 2
		return v
	}
	units := func(n int) []uint16 {
		out := make([]uint16, n)
		for i := range out {
			out[i] = u16()
		}
		return out
	}
	for n := int(u16()); n > 0 && pos <= len(d); n-- {
		id := u16()
		singles[id] = units(256)
	}
	for n := int(u16()); n > 0 && pos <= len(d); n-- {
		id := u16()
		m := &mixed{single: units(256), double: map[byte][]uint16{}, beyond: map[uint16]rune{}}
		for leads := int(u16()); leads > 0 && pos <= len(d); leads-- {
			lead := u16()
			m.double[byte(lead)] = units(trails)
		}
		for extra := int(u16()); extra > 0 && pos <= len(d); extra-- {
			key := u16()
			hi, lo := u16(), u16()
			m.beyond[key] = rune(uint32(hi)<<16 | uint32(lo))
		}
		mixeds[id] = m
	}
}

// Known reports whether Decode has tables for the CCSID.
func Known(ccsid uint16) bool {
	once.Do(load)
	if _, ok := singles[ccsid]; ok {
		return true
	}
	if _, ok := mixeds[resolve(ccsid)]; ok {
		return true
	}
	_, ok := pureDouble[ccsid]
	return ok
}

func resolve(ccsid uint16) uint16 {
	if to, ok := mixedAlias[ccsid]; ok {
		return to
	}
	return ccsid
}

// Decode converts host text in the CCSID to a string; ok is false when there are no tables for
// it. In a mixed page the shift-out and shift-in bytes switch between the two parts and give no
// character of their own. A byte or pair the page does not assign becomes U+FFFD.
func Decode(b []byte, ccsid uint16) (string, bool) {
	once.Do(load)
	if of, ok := pureDouble[ccsid]; ok {
		m := mixeds[of]
		if m == nil {
			return "", false
		}
		var sb strings.Builder
		m.pairs(&sb, b)
		return sb.String(), true
	}
	if m := mixeds[resolve(ccsid)]; m != nil {
		var sb strings.Builder
		for i := 0; i < len(b); {
			if b[i] != shiftOut {
				if b[i] != shiftIn {
					writeUnit(&sb, m.single[b[i]])
				}
				i++
				continue
			}
			end := i + 1
			for end < len(b) && b[end] != shiftIn {
				end++
			}
			m.pairs(&sb, b[i+1:end])
			i = end
		}
		return sb.String(), true
	}
	if t := singles[ccsid]; t != nil {
		var sb strings.Builder
		for _, c := range b {
			writeUnit(&sb, t[c])
		}
		return sb.String(), true
	}
	return "", false
}

func writeUnit(sb *strings.Builder, u uint16) {
	if u == none || (u >= 0xD800 && u <= 0xDFFF) {
		sb.WriteRune('�')
		return
	}
	sb.WriteRune(rune(u))
}

// pairs decodes double-byte characters; an odd last byte has no partner and becomes U+FFFD.
func (m *mixed) pairs(sb *strings.Builder, b []byte) {
	for i := 0; i < len(b); i += 2 {
		if i+1 >= len(b) {
			sb.WriteRune('�')
			return
		}
		lead, trail := b[i], b[i+1]
		if r, ok := m.beyond[uint16(lead)<<8|uint16(trail)]; ok {
			sb.WriteRune(r)
			continue
		}
		row := m.double[lead]
		if row == nil || trail < 0x40 || trail > 0xFE {
			sb.WriteRune('�')
			continue
		}
		writeUnit(sb, row[trail-0x40])
	}
}
