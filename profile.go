package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// A profile is a second, separate copy of what the app keeps: its own settings folder, saved
// passwords, web data and single-instance identity. TN5250_PROFILE in the environment names
// it. It is there for tests and measurements beside the copy in daily use: a start with a
// profile neither hands over to the running app nor reads or writes its settings. Without the
// variable nothing changes. The managed settings file of an administrator applies to every
// profile.
const profileEnv = "TN5250_PROFILE"

// The name becomes part of a folder name, of the name saved passwords are kept under and of
// the single-instance id (a D-Bus name on Linux): letters, digits, - and _ only.
var profileName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`)

// profile is the name in use, in lower case ("" = none). main sets it before anything asks
// for a folder.
var profile string

// parseProfile checks the value of TN5250_PROFILE. Upper and lower case name the same
// profile, as folder names do on Windows and macOS.
func parseProfile(v string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", nil
	}
	if !profileName.MatchString(v) {
		return "", fmt.Errorf("%s=%q: a profile name is 1 to 32 letters, digits, - or _, and starts with a letter or digit", profileEnv, v)
	}
	return strings.ToLower(v), nil
}

// profiled is name, or name-<profile> when a profile is in use.
func profiled(name string) string {
	if profile == "" {
		return name
	}
	return name + "-" + profile
}

// windowTitle is the title of the first window: with a profile its name is shown, so the copy
// under test is not taken for the one in daily use.
func windowTitle() string {
	if profile == "" {
		return "iOn"
	}
	return "iOn [" + profile + "]"
}

// webviewDataPath is where WebView2 keeps its data on Windows. "" (no profile) leaves the
// default of Wails alone; a profile keeps it in its own settings folder.
func webviewDataPath() string {
	if profile == "" {
		return ""
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(base, profiled(appDirName), "webview")
}
