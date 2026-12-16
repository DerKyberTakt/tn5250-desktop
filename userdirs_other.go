//go:build !windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// userFolder is the user's Downloads ("downloads") or Desktop ("desktop") folder. A Linux
// desktop that follows XDG names these in the user's language and says where they are
// through xdg-user-dir; without it, and on macOS, they are in the home folder.
func userFolder(which string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	name, key := "Downloads", "DOWNLOAD"
	if which == "desktop" {
		name, key = "Desktop", "DESKTOP"
	}
	if runtime.GOOS == "linux" {
		if out, err := exec.Command("xdg-user-dir", key).Output(); err == nil {
			// It answers with the home folder itself when the folder is not set up.
			if p := strings.TrimSpace(string(out)); p != "" && filepath.Clean(p) != filepath.Clean(home) {
				return p, nil
			}
		}
	}
	return filepath.Join(home, name), nil
}
