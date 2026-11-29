package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSqlHistoryFile(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("APPDATA", dir)
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("HOME", dir)
	var a App
	if got, err := a.SqlHistoryLoad(); err != nil || got != "" {
		t.Fatalf("no file yet: %q, %v", got, err)
	}
	const text = `{"version":1,"entries":[{"id":"1","text":"SELECT 1","at":1,"connection":"U@H","outcome":"ok","failed":false}]}`
	if err := a.SqlHistorySave(text); err != nil {
		t.Fatal(err)
	}
	if got, err := a.SqlHistoryLoad(); err != nil || got != text {
		t.Fatalf("round trip: %q, %v", got, err)
	}
	p, err := sqlHistoryPath()
	if err != nil || filepath.Base(p) != "sql-history.json" {
		t.Fatalf("path %q, %v", p, err)
	}
	if rel, err := filepath.Rel(dir, p); err != nil || rel == p {
		t.Fatalf("history file %q is outside the config folder %q", p, dir)
	}
	if err := a.SqlHistorySave("{}"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(p); string(b) != "{}" {
		t.Fatalf("replace: %q", b)
	}
	left, _ := filepath.Glob(filepath.Join(filepath.Dir(p), ".settings-*.tmp"))
	if len(left) != 0 {
		t.Fatalf("temporary files left: %v", left)
	}
}
