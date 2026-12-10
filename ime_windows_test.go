package main

import (
	"os"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"unsafe"
)

func TestImeLanguage(t *testing.T) {
	for layout, want := range map[uintptr]bool{
		0x04110411: true,  // Japanese
		0x04120412: true,  // Korean
		0x08040804: true,  // Chinese (Simplified)
		0x04040404: true,  // Chinese (Traditional)
		0x04090409: false, // English (United States)
		0x04070407: false, // German
		0:          false,
	} {
		if got := imeLanguage(layout); got != want {
			t.Errorf("imeLanguage(%08X) = %t, want %t", layout, got, want)
		}
	}
}

func TestImeDescribeNotInFront(t *testing.T) {
	if got := imeDescribe(0, 0); !strings.Contains(got, "not in front") {
		t.Errorf("imeDescribe(0, 0) = %q", got)
	}
}

// The open status set through the default IME window of a window is the status read back:
// the message and its commands are the right ones for the input method of this system. The
// window is this test's own, hidden and never in front, so no other program's input method
// is touched. Not on a build server, which may have no interactive desktop.
func TestImeControlRoundTrip(t *testing.T) {
	if os.Getenv("CI") != "" {
		t.Skip("needs an interactive desktop")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	create := imeUser32.NewProc("CreateWindowExW")
	destroy := imeUser32.NewProc("DestroyWindow")
	class, _ := syscall.UTF16PtrFromString("STATIC")
	w, _, _ := create.Call(0, uintptr(unsafe.Pointer(class)), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
	if w == 0 {
		t.Skip("no window could be made")
	}
	defer destroy.Call(w)
	was, ok := imeControl(w, imcGetOpenStatus, 0)
	if !ok {
		t.Skip("this thread has no default IME window")
	}
	defer imeControl(w, imcSetOpenStatus, was)
	for _, want := range []uintptr{1, 0, 1, 0} {
		if _, ok := imeControl(w, imcSetOpenStatus, want); !ok {
			t.Fatalf("set open %d: no answer", want)
		}
		got, ok := imeControl(w, imcGetOpenStatus, 0)
		if !ok || got != want {
			t.Fatalf("open status after set %d: %d (answered %t)", want, got, ok)
		}
	}
	if text := imeDescribe(w, 0x04110411); !strings.Contains(text, "focus window Static") || !strings.Contains(text, "keyboard layout 0411") || !strings.Contains(text, "input method open 0") {
		t.Errorf("imeDescribe = %q", text)
	}
}
