package main

import "testing"

func TestFrameFromSettings(t *testing.T) {
	cases := []struct {
		name, text, want string
	}{
		{"no file", "", frameApp},
		{"no key", `{"version":1,"sessions":[]}`, frameApp},
		{"system", `{"version":1,"windowFrame":"system"}`, frameSystem},
		{"app", `{"version":1,"windowFrame":"app"}`, frameApp},
		{"another word", `{"windowFrame":"none"}`, frameApp},
		{"with a byte-order mark", "\uFEFF" + `{"windowFrame":"system"}`, frameSystem},
		{"not JSON", `{"windowFrame":`, frameApp},
		{"wrong type", `{"windowFrame":true}`, frameApp},
	}
	for _, c := range cases {
		if got := frameFromSettings(c.text); got != c.want {
			t.Errorf("%s: frameFromSettings = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestShellURL(t *testing.T) {
	if got, want := shellURL(mainWindow, frameApp, "windows"), "/?frame=app&os=windows"; got != want {
		t.Errorf("main window: %q, want %q", got, want)
	}
	if got, want := shellURL("win-2", frameSystem, "linux"), "/?frame=system&os=linux&window=win-2"; got != want {
		t.Errorf("second window: %q, want %q", got, want)
	}
}
