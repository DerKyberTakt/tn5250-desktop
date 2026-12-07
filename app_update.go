package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/DerKyberTakt/tn5250-desktop/internal/update"
)

// assetAppImage is the AppImage of the architecture this build runs as: the release has one
// per architecture, named the way AppImage names them (x86_64, aarch64).
var assetAppImage = "tn5250-terminal-" + appImageArch(runtime.GOARCH) + ".AppImage"

func appImageArch(goarch string) string {
	if goarch == "arm64" {
		return "aarch64"
	}
	return "x86_64"
}

// Release asset names, fixed by .github/workflows/release.yml.
const (
	assetSetup    = "tn5250-terminal-setup-x64.exe"
	assetPortable = "tn5250-terminal-portable-x64.zip"
	assetMacZip   = "tn5250-terminal-macos-universal.zip"
	exeName       = "tn5250-terminal.exe"
	// updatedFromFlag is passed to the new exe after a portable swap so it waits for
	// the old process to exit (the single-instance lock would otherwise hand off to it).
	updatedFromFlag = "--updated-from="
)

// UpdateInfo is what Check for Updates shows.
type UpdateInfo struct {
	Current   string `json:"current"`
	Latest    string `json:"latest"`    // tag, e.g. "v0.1.3"; empty when no release exists
	Available bool   `json:"available"` // Latest is newer than Current
	Page      string `json:"page"`      // release notes page
	// Mode is how this copy updates: "installer" (per-user setup, silent), "portable"
	// (exe swapped in place), "appimage", "bundle" (the macOS .app swapped in place), or
	// "manual" (download from the page).
	Mode   string `json:"mode"`
	Reason string `json:"reason,omitempty"` // why Mode is "manual"
	// Notes are the CHANGELOG.md sections between Current and Latest (newest first),
	// read from the repository at Latest; nil when the file could not be read.
	Notes []update.Release `json:"notes,omitempty"`
}

// UpdateCheck asks GitHub for the latest release.
func (a *App) UpdateCheck() (UpdateInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	c := update.New()
	info := UpdateInfo{Current: appVersion}
	info.Mode, info.Reason = updateMode()
	tag, err := c.Latest(ctx)
	if errors.Is(err, update.ErrNoRelease) {
		return info, nil
	}
	if err != nil {
		return info, friendlyUpdateError(err)
	}
	info.Latest = tag
	info.Page = c.ReleasePage(tag)
	info.Available = update.Compare(tag, appVersion) > 0
	if info.Available {
		// The notes are a courtesy: a missing or unreadable file leaves the dialog
		// pointing at the release page.
		if text, err := c.Changelog(ctx, tag); err == nil {
			info.Notes = update.NotesSince(text, appVersion, tag)
		}
	}
	return info, nil
}

// UpdateProgress is the "update:progress" payload (bytes).
type UpdateProgress struct {
	Done  int64 `json:"done"`
	Total int64 `json:"total"`
}

// UpdateInstall downloads the release tagged tag, verifies it against SHA256SUMS,
// starts the new version and quits this one. Progress goes out as
// "update:progress" events (done, total bytes).
func (a *App) UpdateInstall(tag string) error {
	mode, reason := updateMode()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	c := update.New()
	progress := func(done, total int64) {
		a.emit("update:progress", UpdateProgress{Done: done, Total: total})
	}
	exe, err := currentExe()
	if err != nil {
		return err
	}
	switch mode {
	case "installer":
		dir := filepath.Join(os.TempDir(), "tn5250-terminal-update")
		setup, err := c.Download(ctx, tag, assetSetup, dir, progress)
		if err != nil {
			return friendlyUpdateError(err)
		}
		// The installer waits for this process to let go of the exe, then restarts it.
		if err := exec.Command(setup, "/S", "/relaunch").Start(); err != nil {
			return fmt.Errorf("could not start the installer: %w", err)
		}
	case "appimage":
		dir := filepath.Dir(exe)
		// Download into a private folder beside the AppImage (same filesystem, so the final
		// rename is atomic). The installed file is never removed or touched until the
		// verified download is renamed over it.
		work, err := os.MkdirTemp(dir, ".tn5250-update-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(work)
		got, err := c.Download(ctx, tag, assetAppImage, work, progress)
		if err != nil {
			return friendlyUpdateError(err)
		}
		if err := installAppImage(exe, got); err != nil {
			return fmt.Errorf("could not replace %s (the installed copy was kept): %w", filepath.Base(exe), err)
		}
		cmd := exec.Command(exe, updatedFromFlag+strconv.Itoa(os.Getpid()))
		cmd.Dir = dir
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("updated, but could not restart: %w", err)
		}
	case "portable":
		dir := filepath.Dir(exe)
		next := exe + ".new"
		zipPath, err := c.Download(ctx, tag, assetPortable, filepath.Join(os.TempDir(), "tn5250-terminal-update"), progress)
		if err != nil {
			return friendlyUpdateError(err)
		}
		if err := update.ExtractFile(zipPath, exeName, next); err != nil {
			return err
		}
		_ = os.Remove(zipPath)
		if err := update.Replace(exe, next); err != nil {
			_ = os.Remove(next)
			return fmt.Errorf("could not replace %s: %w", filepath.Base(exe), err)
		}
		cmd := exec.Command(exe, updatedFromFlag+strconv.Itoa(os.Getpid()))
		cmd.Dir = dir
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("updated, but could not restart: %w", err)
		}
	case "bundle":
		// macOS: the universal zip holds the .app; ditto (on every Mac) unpacks it with the
		// executable bits, symlinks and resource forks Go's zip reader would drop. A zip our
		// own code downloaded carries no quarantine attribute, so the new bundle opens without
		// the right-click > Open step. The bundle is swapped while this copy runs (its files
		// stay mapped), then the new one is opened and this one quits.
		bundle, ok := appBundle(exe)
		if !ok {
			return errors.New("this copy does not run from an .app bundle")
		}
		work := filepath.Join(os.TempDir(), "tn5250-terminal-update")
		zipPath, err := c.Download(ctx, tag, assetMacZip, work, progress)
		if err != nil {
			return friendlyUpdateError(err)
		}
		unpacked := filepath.Join(work, "unpacked")
		_ = os.RemoveAll(unpacked)
		if err := os.MkdirAll(unpacked, 0o755); err != nil {
			return err
		}
		if out, err := exec.Command("ditto", "-x", "-k", zipPath, unpacked).CombinedOutput(); err != nil {
			return fmt.Errorf("could not unpack the update: %s", strings.TrimSpace(string(out)))
		}
		_ = os.Remove(zipPath)
		newApp, err := findBundle(unpacked)
		if err != nil {
			return err
		}
		if err := update.ReplaceDir(bundle, newApp); err != nil {
			return fmt.Errorf("could not replace %s: %w", filepath.Base(bundle), err)
		}
		if err := exec.Command("open", "-n", bundle, "--args", updatedFromFlag+strconv.Itoa(os.Getpid())).Start(); err != nil {
			return fmt.Errorf("updated, but could not restart: %w", err)
		}
	default:
		return errors.New(reason)
	}
	// Let the page receive the result, then exit so the new version can start.
	go func() {
		time.Sleep(300 * time.Millisecond)
		if a.wails != nil {
			a.wails.Quit()
		}
	}()
	return nil
}

// installAppImage puts the verified download over the installed AppImage. The download
// must already sit on the same filesystem (a private folder beside exe). The installed
// file is never removed first: rename(2) replaces it atomically, and when anything fails
// before that the installed copy is untouched. The download is never deleted here.
func installAppImage(exe, downloaded string) error {
	if filepath.Clean(exe) == filepath.Clean(downloaded) {
		return errors.New("the download and the installed file are the same path")
	}
	if err := os.Chmod(downloaded, 0o755); err != nil {
		return err
	}
	return os.Rename(downloaded, exe)
}

func currentExe() (string, error) {
	if p := os.Getenv("APPIMAGE"); p != "" && runtime.GOOS == "linux" {
		return p, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	return exe, nil
}

// updateMode tells how this copy can update itself.
func updateMode() (mode, reason string) {
	exe, err := currentExe()
	if err != nil {
		return "manual", err.Error()
	}
	dir := filepath.Dir(exe)
	switch runtime.GOOS {
	case "windows":
		// The per-user installer puts uninstall.exe next to the app.
		if _, err := os.Stat(filepath.Join(dir, "uninstall.exe")); err == nil {
			return "installer", ""
		}
		// The MSI installs for all users under Program Files; IT rolls out the next MSI.
		for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"} {
			if pf := os.Getenv(env); pf != "" && strings.HasPrefix(strings.ToLower(exe), strings.ToLower(filepath.Clean(pf))+string(filepath.Separator)) {
				return "manual", "This copy was installed for all users (MSI); install the next MSI, or download from the release page."
			}
		}
		if !strings.EqualFold(filepath.Base(exe), exeName) {
			return "manual", "This copy is not named " + exeName + "; download the update from the release page."
		}
		if !update.Writable(dir) {
			return "manual", "The folder " + dir + " is read-only; download the update from the release page."
		}
		return "portable", ""
	case "linux":
		if os.Getenv("APPIMAGE") != "" && update.Writable(dir) {
			return "appimage", ""
		}
		return "manual", "Install updates with your package manager or from the release page."
	case "darwin":
		bundle, ok := appBundle(exe)
		if !ok {
			return "manual", "This copy does not run from an .app bundle; download the new .dmg from the release page."
		}
		if strings.HasPrefix(bundle, "/Volumes/") {
			return "manual", "The app is running from the disk image; drag it to Applications first, then update from there."
		}
		if !update.Writable(filepath.Dir(bundle)) {
			return "manual", "The folder " + filepath.Dir(bundle) + " is not writable by you; download the new .dmg from the release page, or move the app to your own Applications folder."
		}
		return "bundle", ""
	default:
		return "manual", "Download the update from the release page."
	}
}

// afterUpdate runs before the window opens: a swapped-in exe waits for the old one
// to exit, and the exe left over from the swap is removed.
func afterUpdate(args []string) {
	for _, a := range args {
		if pid, ok := strings.CutPrefix(a, updatedFromFlag); ok {
			if n, err := strconv.Atoi(pid); err == nil {
				waitForExit(n, 15*time.Second)
			}
		}
	}
	exe, err := currentExe()
	if err != nil {
		return
	}
	go func() {
		for i := 0; i < 6 && !update.RemoveOld(exe); i++ {
			time.Sleep(5 * time.Second)
		}
		if bundle, ok := appBundle(exe); ok {
			for i := 0; i < 6 && !update.RemoveOldDir(bundle); i++ {
				time.Sleep(5 * time.Second)
			}
		}
	}()
}

// appBundle returns the .app folder an executable runs from (…/Name.app/Contents/MacOS/exe).
func appBundle(exe string) (string, bool) {
	macos := filepath.Dir(exe)
	contents := filepath.Dir(macos)
	app := filepath.Dir(contents)
	if filepath.Base(macos) != "MacOS" || filepath.Base(contents) != "Contents" || !strings.HasSuffix(strings.ToLower(app), ".app") {
		return "", false
	}
	return app, true
}

// findBundle returns the one .app folder an unpacked update holds.
func findBundle(dir string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".app") {
			return filepath.Join(dir, e.Name()), nil
		}
	}
	return "", errors.New("the update holds no .app bundle")
}

func friendlyUpdateError(err error) error {
	msg := err.Error()
	switch {
	case strings.Contains(msg, "x509"), strings.Contains(msg, "certificate"):
		return fmt.Errorf("could not verify github.com's certificate (a proxy may be intercepting HTTPS): %w", err)
	case strings.Contains(msg, "no such host"), strings.Contains(msg, "dial tcp"), strings.Contains(msg, "timeout"),
		strings.Contains(msg, "Client.Timeout"), strings.Contains(msg, "connection refused"):
		return fmt.Errorf("could not reach github.com (offline, or a proxy is required: set HTTPS_PROXY): %w", err)
	}
	return err
}
