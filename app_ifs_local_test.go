package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestFreeNameKeepsWhatIsThere(t *testing.T) {
	dir := t.TempDir()
	taken := map[string]bool{}
	first := freeName(dir, "report.csv", taken)
	if first != filepath.Join(dir, "report.csv") {
		t.Fatalf("first = %q", first)
	}
	// The same name asked for twice in one download: the second one moves on.
	if second := freeName(dir, "report.csv", taken); second != filepath.Join(dir, "report (1).csv") {
		t.Fatalf("second = %q", second)
	}
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "notes (1).txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := freeName(dir, "notes.txt", nil); got != filepath.Join(dir, "notes (2).txt") {
		t.Fatalf("notes = %q", got)
	}
	// A name that is all extension keeps its shape.
	if err := os.WriteFile(filepath.Join(dir, ".profile"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := freeName(dir, ".profile", nil); got != filepath.Join(dir, ".profile (1)") {
		t.Fatalf("dot file = %q", got)
	}
}

func TestLocalFolderTakesOnlyKnownPlaces(t *testing.T) {
	a := &App{}
	if _, err := a.localFolder(t.TempDir()); err == nil {
		t.Fatal("a folder that was never picked was accepted")
	}
	if _, err := a.localFolder(""); err == nil {
		t.Fatal("an empty destination was accepted")
	}
	picked := t.TempDir()
	a.ifs().picked[filepath.Clean(picked)] = true
	got, err := a.localFolder(picked)
	if err != nil || got != filepath.Clean(picked) {
		t.Fatalf("picked folder: %q, %v", got, err)
	}
	for _, which := range []string{"downloads", "desktop"} {
		if p, err := a.localFolder(which); err != nil || !filepath.IsAbs(p) {
			t.Fatalf("%s: %q, %v", which, p, err)
		}
	}
}

func TestSaveTextWritesUnderAFreeNameAndRemembersIt(t *testing.T) {
	a := &App{}
	dir := t.TempDir()
	a.ifs().picked[filepath.Clean(dir)] = true
	one, err := a.IfsSaveText(dir, "QCLSRC.MBR", "PGM\nENDPGM\n")
	if err != nil {
		t.Fatal(err)
	}
	two, err := a.IfsSaveText(dir, "QCLSRC.MBR", "second")
	if err != nil {
		t.Fatal(err)
	}
	if one == two || filepath.Base(two) != "QCLSRC (1).MBR" {
		t.Fatalf("names: %q, %q", one, two)
	}
	if b, _ := os.ReadFile(one); string(b) != "PGM\nENDPGM\n" {
		t.Fatalf("first file changed: %q", b)
	}
	// A name the host chose cannot leave the folder.
	out, err := a.IfsSaveText(dir, `..\..\evil.txt`, "x")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(out) != filepath.Clean(dir) {
		t.Fatalf("left the folder: %q", out)
	}
	if !a.ifs().local[one] || !a.ifs().local[two] {
		t.Fatal("the saved files were not remembered")
	}
	if _, err := a.IfsSaveText(t.TempDir(), "a.txt", "x"); err == nil {
		t.Fatal("wrote into a folder that was never picked")
	}
}

func TestOpenLocalOnlyOpensWhatThisRunDownloaded(t *testing.T) {
	a := &App{}
	stranger := filepath.Join(t.TempDir(), "letter.txt")
	if err := os.WriteFile(stranger, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := a.IfsOpenLocal(stranger, false); err == nil {
		t.Fatal("opened a file this run did not download")
	}
}

func TestRunsWhenOpened(t *testing.T) {
	for _, name := range []string{"setup.EXE", "job.bat", "x.ps1", "tool.jar", "link.lnk", "run.sh", "App.AppImage", "page.hta"} {
		if !runsWhenOpened(name) {
			t.Errorf("%s would be opened", name)
		}
	}
	for _, name := range []string{"report.csv", "notes.txt", "invoice.pdf", "data.json", "photo.png", "README", "source.rpgle"} {
		if runsWhenOpened(name) {
			t.Errorf("%s would only be shown in its folder", name)
		}
	}
}
