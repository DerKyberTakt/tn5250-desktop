package main

import (
	"fmt"
	"os"
	"sync"
	"syscall"
	"unsafe"
)

// The system input method (IME) of a double-byte session, on Windows.
//
// IBM's clients open the input method when the cursor comes into a field that takes only
// double-byte text and close it in a single-byte field. A web page cannot do that, so the
// terminal page asks for it (ImeSet) and it is done here, the documented way for a window
// of another thread: the default IME window of the window that has the keyboard focus takes
// WM_IME_CONTROL with IMC_SETOPENSTATUS. The focus is in the WebView, a window of another
// process inside ours, so the foreground window must be one of this program's: the input
// method of another program is never touched.
//
// Only while the keyboard is set to Japanese, Korean or Chinese. With any other keyboard
// there is no input method to open, and nothing is sent.

var (
	imeUser32 = syscall.NewLazyDLL("user32.dll")
	imeImm32  = syscall.NewLazyDLL("imm32.dll")

	imeGetForegroundWindow      = imeUser32.NewProc("GetForegroundWindow")
	imeGetWindowThreadProcessID = imeUser32.NewProc("GetWindowThreadProcessId")
	imeGetGUIThreadInfo         = imeUser32.NewProc("GetGUIThreadInfo")
	imeGetKeyboardLayout        = imeUser32.NewProc("GetKeyboardLayout")
	imeGetClassNameW            = imeUser32.NewProc("GetClassNameW")
	imeSendMessageTimeoutW      = imeUser32.NewProc("SendMessageTimeoutW")
	imeImmGetDefaultIMEWnd      = imeImm32.NewProc("ImmGetDefaultIMEWnd")
	imeLast                     string
	imeLastMu                   sync.Mutex
)

const (
	wmImeControl         = 0x0283
	imcGetConversionMode = 0x0001
	imcGetOpenStatus     = 0x0005
	imcSetOpenStatus     = 0x0006
	smtoAbortIfHung      = 0x0002
	imeAnswerMillis      = 200

	langChinese  = 0x04
	langJapanese = 0x11
	langKorean   = 0x12
)

// GUITHREADINFO.
type imeGUIThreadInfo struct {
	cbSize      uint32
	flags       uint32
	hwndActive  uintptr
	hwndFocus   uintptr
	hwndCapture uintptr
	hwndMenu    uintptr
	hwndMove    uintptr
	hwndCaret   uintptr
	rcCaret     [4]int32
}

// imeFocus is the window that has the keyboard focus, when the foreground window is one of
// this program's; 0 otherwise. layout is the keyboard layout of that window's thread.
func imeFocus() (focus uintptr, layout uintptr) {
	fg, _, _ := imeGetForegroundWindow.Call()
	if fg == 0 {
		return 0, 0
	}
	var pid uint32
	tid, _, _ := imeGetWindowThreadProcessID.Call(fg, uintptr(unsafe.Pointer(&pid)))
	if tid == 0 || pid != uint32(os.Getpid()) {
		return 0, 0
	}
	info := imeGUIThreadInfo{}
	info.cbSize = uint32(unsafe.Sizeof(info))
	focus = fg
	if ok, _, _ := imeGetGUIThreadInfo.Call(tid, uintptr(unsafe.Pointer(&info))); ok != 0 && info.hwndFocus != 0 {
		focus = info.hwndFocus
	}
	focusThread, _, _ := imeGetWindowThreadProcessID.Call(focus, 0)
	layout, _, _ = imeGetKeyboardLayout.Call(focusThread)
	return focus, layout
}

// imeLanguage: the keyboard layout is one whose input method composes text.
func imeLanguage(layout uintptr) bool {
	switch layout & 0x3ff {
	case langJapanese, langKorean, langChinese:
		return true
	}
	return false
}

// imeControl sends one WM_IME_CONTROL to the default IME window of w. ok is false when
// there is none or it did not answer in time.
func imeControl(w uintptr, command, value uintptr) (answer uintptr, ok bool) {
	ime, _, _ := imeImmGetDefaultIMEWnd.Call(w)
	if ime == 0 {
		return 0, false
	}
	sent, _, _ := imeSendMessageTimeoutW.Call(ime, wmImeControl, command, value, smtoAbortIfHung, imeAnswerMillis, uintptr(unsafe.Pointer(&answer)))
	return answer, sent != 0
}

func imeDescribe(focus, layout uintptr) string {
	if focus == 0 {
		return "the program's window is not in front"
	}
	class := make([]uint16, 128)
	n, _, _ := imeGetClassNameW.Call(focus, uintptr(unsafe.Pointer(&class[0])), uintptr(len(class)))
	text := fmt.Sprintf("focus window %s; keyboard layout %04X", syscall.UTF16ToString(class[:n]), layout&0xffff)
	open, ok := imeControl(focus, imcGetOpenStatus, 0)
	if !ok {
		return text + "; no answer from the input method"
	}
	mode, _ := imeControl(focus, imcGetConversionMode, 0)
	return fmt.Sprintf("%s; input method open %d; conversion mode 0x%X", text, open, mode)
}

// ImeSet opens or closes the system input method for the terminal that has the keyboard
// focus (see the top of this file). Nothing happens when the keyboard is not a Japanese,
// Korean or Chinese one, or when another program is in front.
func (a *App) ImeSet(open bool) {
	focus, layout := imeFocus()
	if focus == 0 || !imeLanguage(layout) {
		return
	}
	before := imeDescribe(focus, layout)
	value := uintptr(0)
	if open {
		value = 1
	}
	_, ok := imeControl(focus, imcSetOpenStatus, value)
	imeLastMu.Lock()
	imeLast = fmt.Sprintf("asked for open %d (answered: %t); before: %s", value, ok, before)
	imeLastMu.Unlock()
}

// ImeInfo is the state of the input method for the Diagnostic Report: the window that has
// the keyboard focus, the keyboard layout, whether the input method is open, and what the
// last ImeSet found and did. No text that was typed.
func (a *App) ImeInfo() []string {
	focus, layout := imeFocus()
	imeLastMu.Lock()
	last := imeLast
	imeLastMu.Unlock()
	if last == "" {
		last = "none in this run"
	}
	return []string{"Now: " + imeDescribe(focus, layout), "Last switch by field type: " + last}
}
