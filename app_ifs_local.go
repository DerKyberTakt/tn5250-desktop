package main

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/DerKyberTakt/tn5250-desktop/internal/hostserver/ifs"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Downloads that go straight into a folder of this computer, as ACS has them (Download puts
// the file into Downloads without a question; Download... offers Downloads, the Desktop or a
// folder to pick), and opening what was downloaded.
//
// The front end never names a local path of its own: a destination is "downloads", "desktop"
// or a folder the user picked in IfsPickFolder during this run, and only something this run
// downloaded can be opened.

// IfsDownloaded is what a download into a folder did.
type IfsDownloaded struct {
	Files  int    `json:"files"`
	Folder string `json:"folder"`
	// Paths has the local path of every item asked for: a file, or the folder made for a folder.
	Paths []string `json:"paths"`
}

// IfsPickFolder asks for a folder of this computer to download into ("" when cancelled).
func (a *App) IfsPickFolder() (string, error) {
	dir, err := a.wails.Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{Title: "Download to folder", CanChooseDirectories: true, CanChooseFiles: false, CanCreateDirectories: true}).PromptForSingleSelection()
	if err != nil || dir == "" {
		return "", err
	}
	dir = filepath.Clean(dir)
	st := a.ifs()
	st.mu.Lock()
	st.picked[dir] = true
	st.mu.Unlock()
	return dir, nil
}

// localFolder resolves a destination: the user's Downloads or Desktop folder, or a folder picked in this run.
func (a *App) localFolder(dest string) (string, error) {
	if dest == "downloads" || dest == "desktop" {
		return userFolder(dest)
	}
	st := a.ifs()
	st.mu.Lock()
	ok := dest != "" && st.picked[filepath.Clean(dest)]
	st.mu.Unlock()
	if !ok {
		return "", errors.New("pick the folder to download into first")
	}
	return filepath.Clean(dest), nil
}

// freeName is dir/name when nothing is there, else "stem (1).ext", "stem (2).ext" ... as a
// browser names a second download. taken holds the names this call has given out already.
func freeName(dir, name string, taken map[string]bool) string {
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	if stem == "" { // ".profile": the whole name is the stem
		stem, ext = name, ""
	}
	for i := 0; ; i++ {
		p := filepath.Join(dir, name)
		if i > 0 {
			p = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", stem, i, ext))
		}
		if _, err := os.Lstat(p); errors.Is(err, os.ErrNotExist) && !taken[p] {
			if taken != nil {
				taken[p] = true
			}
			return p
		}
		if i > 9999 {
			return p
		}
	}
}

func (a *App) rememberLocal(paths ...string) {
	st := a.ifs()
	st.mu.Lock()
	for _, p := range paths {
		st.local[filepath.Clean(p)] = true
	}
	st.mu.Unlock()
}

// IfsDownloadTo copies the remote paths into dest ("downloads", "desktop" or a picked folder)
// without a dialog. Nothing that is there already is replaced: the copy gets a free name.
func (a *App) IfsDownloadTo(id string, remotes []string, dest, transfer string) (IfsDownloaded, error) {
	var out IfsDownloaded
	s, err := a.ifsSession(id)
	if err != nil {
		return out, err
	}
	if len(remotes) == 0 {
		return out, nil
	}
	dir, err := a.localFolder(dest)
	if err != nil {
		return out, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return out, err
	}
	c, err := transferClient(s)
	if err != nil {
		return out, err
	}
	defer c.Close()
	var files []plannedFile
	var dirs []string
	taken := map[string]bool{}
	for _, r := range remotes {
		r = ifs.Clean(r)
		local := freeName(dir, safeLocalName(path.Base(r)), taken)
		if err := planDownload(c, r, local, 0, &files, &dirs); err != nil {
			return out, err
		}
		out.Paths = append(out.Paths, local)
	}
	out.Folder = dir
	out.Files, err = a.copyPlanned(c, files, dirs, transfer)
	a.rememberLocal(out.Paths...)
	return out, err
}

// IfsSaveText writes text (a host file the front end converted to UTF-8) into dest under a
// free name and returns where it went.
func (a *App) IfsSaveText(dest, name, text string) (string, error) {
	dir, err := a.localFolder(dest)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	p := freeName(dir, safeLocalName(name), nil)
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		return "", err
	}
	a.rememberLocal(p)
	return p, nil
}

// runsWhenOpened is true for a file the system would run instead of showing: a program, a
// script, an installer, a shortcut. A host can hold anything, so such a download is shown in
// its folder and never opened by this app.
func runsWhenOpened(p string) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".exe", ".com", ".bat", ".cmd", ".scr", ".pif", ".msi", ".msp", ".msix", ".appx", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta", ".cpl", ".jar", ".lnk", ".url", ".scf", ".inf", ".reg", ".dll", ".chm", ".application", ".gadget",
		".sh", ".bash", ".zsh", ".command", ".app", ".desktop", ".appimage", ".deb", ".rpm", ".pkg", ".dmg", ".py", ".pl", ".rb", ".php", ".run", ".bin":
		return true
	}
	return false
}

// IfsOpenLocal shows something this run downloaded: a document opens in the program the
// system has for it; a folder, anything that would run, or reveal=true opens the file
// manager with the item selected.
func (a *App) IfsOpenLocal(p string, reveal bool) error {
	p = filepath.Clean(p)
	st := a.ifs()
	st.mu.Lock()
	ok := st.local[p]
	st.mu.Unlock()
	if !ok {
		return errors.New("only a file this window downloaded can be opened")
	}
	info, err := os.Stat(p)
	if err != nil {
		return err
	}
	if reveal || info.IsDir() || runsWhenOpened(p) {
		return a.wails.Env.OpenFileManager(p, true)
	}
	return a.wails.Browser.OpenFile(p)
}
