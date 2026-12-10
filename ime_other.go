//go:build !windows

package main

// ImeSet opens or closes the system input method by the field the cursor is in. Done on
// Windows only (ime_windows.go): macOS and Linux give a program no such call for the input
// method of a web view, so the request is dropped.
func (a *App) ImeSet(open bool) {}

// ImeInfo is the state of the input method for the Diagnostic Report; Windows only.
func (a *App) ImeInfo() []string { return nil }
