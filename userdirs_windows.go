package main

import "golang.org/x/sys/windows"

// userFolder is the user's Downloads ("downloads") or Desktop ("desktop") folder as Windows
// knows it: either may have been moved (a Desktop kept in a cloud folder, Downloads on
// another drive), so the profile folder plus a fixed name is not good enough.
func userFolder(which string) (string, error) {
	id := windows.FOLDERID_Downloads
	if which == "desktop" {
		id = windows.FOLDERID_Desktop
	}
	return windows.KnownFolderPath(id, 0)
}
