package main

import (
	"path/filepath"
	"runtime"
	"testing"
)

func TestParseProfile(t *testing.T) {
	good := map[string]string{"": "", "  ": "", "bench": "bench", "Bench-2": "bench-2", " perf_a ": "perf_a", "7": "7"}
	for in, want := range good {
		got, err := parseProfile(in)
		if err != nil || got != want {
			t.Errorf("parseProfile(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"-x", "_x", "a b", "a/b", `a\b`, "..", "a.b", "é", "abcdefghijklmnopqrstuvwxyz0123456789"} {
		if got, err := parseProfile(in); err == nil {
			t.Errorf("parseProfile(%q) = %q, want an error", in, got)
		}
	}
}

func withProfile(t *testing.T, name string) {
	t.Helper()
	old := profile
	profile = name
	t.Cleanup(func() { profile = old })
}

func TestProfiledNames(t *testing.T) {
	withProfile(t, "")
	if got := profiled(appDirName); got != appDirName {
		t.Errorf("no profile: %q", got)
	}
	if windowTitle() != "iOn" || webviewDataPath() != "" {
		t.Errorf("no profile: title %q, web data %q", windowTitle(), webviewDataPath())
	}
	withProfile(t, "bench")
	if got := profiled(appDirName); got != appDirName+"-bench" {
		t.Errorf("profile: %q", got)
	}
	if got := profiled(keyringService); got == keyringService {
		t.Errorf("saved passwords of a profile must not share the name %q", got)
	}
	if windowTitle() != "iOn [bench]" {
		t.Errorf("title %q", windowTitle())
	}
}

// The settings folder of a profile is beside the usual one, never inside or equal to it.
func TestProfileConfigDir(t *testing.T) {
	root := t.TempDir()
	switch runtime.GOOS {
	case "windows":
		t.Setenv("AppData", root)
	case "darwin":
		t.Setenv("HOME", root)
	default:
		t.Setenv("XDG_CONFIG_HOME", root)
	}
	withProfile(t, "")
	plain, err := configDir()
	if err != nil {
		t.Fatal(err)
	}
	withProfile(t, "bench")
	own, err := configDir()
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(plain) != appDirName || filepath.Base(own) != appDirName+"-bench" || filepath.Dir(plain) != filepath.Dir(own) {
		t.Errorf("settings folders: %q and %q", plain, own)
	}
	if got := webviewDataPath(); got != filepath.Join(own, "webview") {
		t.Errorf("web data %q, want it inside %q", got, own)
	}
}
