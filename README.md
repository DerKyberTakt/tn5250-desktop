<img src="build/appicon.svg" alt="" width="96" align="right">

# iOn for IBM i (desktop)

[![Release](https://img.shields.io/github/v/release/DerKyberTakt/tn5250-desktop?label=release)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest) [![Downloads](https://img.shields.io/github/downloads/DerKyberTakt/tn5250-desktop/total)](https://github.com/DerKyberTakt/tn5250-desktop/releases) [![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-0078d4)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest) [![CI](https://github.com/DerKyberTakt/tn5250-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/DerKyberTakt/tn5250-desktop/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE) [![Sponsor](https://img.shields.io/github/sponsors/DerKyberTakt?label=sponsor&logo=githubsponsors)](https://github.com/sponsors/DerKyberTakt)

iOn (formerly TN5250 Terminal) is a free, open-source 5250 terminal emulator for IBM i, with
Run SQL Scripts and an IFS browser, as a native desktop app for Windows, Linux and macOS. No Java, no .NET, no browser runtime to install. On Linux the
app uses the system's GTK 4 and WebKitGTK 6.0 libraries ([Linux requirements](#linux-requirements)).

It shares its TN5250 engine and terminal UI with the
[TN5250 Terminal VS Code extension](https://github.com/DerKyberTakt/tn5250-terminal).

### Download the signed app

| | Recommended | Other choices |
| --- | --- | --- |
| **Windows 10 / 11** | [Installer (.exe)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-setup-x64.exe) | [MSI for IT](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-x64.msi) · [Portable (.zip)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-portable-x64.zip) |
| **macOS 11+** | [Disk image (.dmg)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-macos-universal.dmg) | [App (.zip)](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-macos-universal.zip) |
| **Linux x86_64** | [AppImage](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-x86_64.AppImage) | [.deb and .tar.gz](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest) |
| **Linux ARM64** (new) | [AppImage](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest/download/tn5250-terminal-aarch64.AppImage) | [.deb and .tar.gz](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest) |

The Windows files are code-signed and the macOS app is signed with an Apple Developer ID and
notarized by Apple, so they install without "unknown publisher" or "cannot be opened"
warnings. Always download from this page or the
[latest release](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest); a copy
built from source or found elsewhere is not signed. [How to check a download](#check-a-download).

## Features

- 24x80 and 27x132 sessions over telnet or TLS, auto-fit, ACS-style keyboard map,
  bypass sign-on, reconnect with a visible connection status.
- Session tabs, quick connect, saved sessions, ACS-style menus and toolbar. **Import Connections**
  (File menu) brings your ACS 5250 session profiles (`.hod`) over: connection, screen size, code
  page, workstation name, user profile, display, paste, hotspot and keyboard options, field
  colours. A connection already saved is updated from the profile or left alone, your
  choice, with Undo afterwards; passwords are never read.
- **Several windows**, as in ACS: drag a tab out of the window to give the session a window
  of its own, drag it onto another window of the app to merge it there, drag within the
  bar to reorder (also Window > Move Tab to New Window / Merge Tab into Main Window). The
  session keeps running while it moves; closing a window hands its sessions to the main
  window. The Connections panel lists every open tab under its saved session, whichever
  window shows it, and the status bar opens the session log. View > Appearance picks
  System, Light or Dark.
- **Enhanced 5250 interface**: GUI windows with titles, scroll bars you can click and drag
  (DDS `SFLEND(*SCRBAR)`), menu bars, pull-downs, radio buttons, check boxes, selection
  lists and push buttons, continued entry fields, word wrap, cursor progression,
  highlighted entry fields and programmable mouse buttons, as in ACS; an optional scroll
  bar beside every subfile (More... / Bottom). The Enhanced style draws the widgets, the
  Classic style shows the characters a character display shows.
- **Macros**: record what you type and press, then tidy it in a full-screen editor like
  Logitech G HUB's: one chip per step (red keycaps, text, a delay as an underlined number,
  wait for the host, wait for a text, ask for a value), click to change in place, drag to
  move, + to add a step or record more after any step. Name it, give it a key, run it in
  any session. Actions > Macros.
- **Host PC commands**: `STRPCCMD` from a host program asks first, for links and for other
  commands alike, and shows what it wants to open or run (Preferences > Behavior > PC commands
  from the host: ask (default), open links without asking, run everything, off).
- SEU syntax colouring for RPG/RPGLE, CL, DDS and DB2 SQL.
- **Integrated File System browser** (Tools menu): browse, upload, download, rename, Double-click opens folders and files; the viewer tab decodes text by the file's CCSID (EBCDIC included), finds, wraps, edits and saves back, shows binaries as hex, and saves a UTF-8 copy on request.
  delete. It talks to the IBM i file server directly, like IBM i Access Client
  Solutions does, so the host needs only its standard host servers (STRHOSTSVR).
- **Run SQL Scripts** and a **CL / QSH Console** (Tools menu). They use the remote
  command server and the file server, nothing else: a query is materialised in QTEMP,
  copied to a UTF-8 CSV stream file in /tmp and read back, other statements run through
  RUNSQL, Qshell output is captured the same way. Because of that, a statement is at most
  5000 characters, update counts are not reported, NULL shows as an empty field, and the
  first 10,000 rows of a query are kept for paging. A result's column types come from
  QSYS2.SYSCOLUMNS.
- No telemetry. Connections go to the hosts you enter, and to GitHub for the update check
  described next. Passwords are kept in the operating system credential store (Windows
  Credential Manager, macOS Keychain, Linux Secret Service). On Linux how well that protects
  a password depends on the keyring being locked and encrypted.
- Updates from GitHub: the ↓ toolbar button glows green when a new release is out, and
  updates in place after checking the download against the release's `SHA256SUMS`. The
  update check is the only connection the app makes besides your hosts. It is on by default:
  at startup and then every 24 hours while the app runs, it sends an HTTPS GET for
  `https://github.com/DerKyberTakt/tn5250-desktop/releases/latest` and reads the newest release
  tag from the redirect. The one header the app sets is `User-Agent: tn5250-terminal` (no
  version, no operating system, no identifier, no cookies, no token). When a newer release
  exists it also fetches that release's `CHANGELOG.md` from `raw.githubusercontent.com`, and
  Update now downloads from github.com (`*.githubusercontent.com`). GitHub sees your IP
  address like any web server does. To turn the check off, untick Help > Check for Updates
  at Startup, or set `"checkForUpdates": false` in `settings.json` (in the settings folder,
  or in the managed file for a rollout, see [DEPLOYMENT.md](DEPLOYMENT.md)); Help > Check for
  Updates still works by hand. Behind a proxy, set `HTTPS_PROXY`.

## Download

Get the latest release from
[Releases](https://github.com/DerKyberTakt/tn5250-desktop/releases/latest):

**Windows 10 / 11**

- `tn5250-terminal-setup-x64.exe`: installs for the current user only, no administrator
  rights needed (`%LOCALAPPDATA%\Programs\TN5250 Terminal`, Start menu and desktop
  shortcuts, uninstall from Settings > Apps). Silent install: `/S`. Updates itself.
- `tn5250-terminal-x64.msi`: per-machine installer for IT (Program Files, all users;
  `msiexec /i tn5250-terminal-x64.msi /qn` for a silent install, `/x` to remove). A copy
  installed this way does not update itself; roll out the next MSI.
- `tn5250-terminal-portable-x64.zip`: one exe to run from any folder. Updates itself.

The exe, the installer and the MSI are signed through Azure Artifact Signing. A new
certificate builds its reputation with Microsoft over the first downloads, so SmartScreen
may still ask once on some PCs; it then names the publisher instead of "unknown
publisher". Settings are kept in
`%APPDATA%\tn5250-terminal` and survive updates and uninstalls. For a rollout to many PCs,
put the company's connections, defaults and macros in `%ProgramData%\tn5250-terminal\settings.json`:
every user of the machine sees them read-only next to their own, and a change there reaches
everyone at their next start. [DEPLOYMENT.md](DEPLOYMENT.md) has the details and an example file.

**Linux (x86_64, GTK 4 + WebKitGTK 6.0)**

- `tn5250-terminal-x86_64.AppImage`: `chmod +x` and run; updates itself in place.
- `tn5250-terminal_<version>_amd64.deb`: Debian 13+, Ubuntu 24.04+ and derivatives
  (`sudo apt install ./tn5250-terminal_<version>_amd64.deb`).
- Linux on ARM64 (Raspberry Pi, ARM virtual machines) has the same three files, named
  `aarch64` (AppImage) and `arm64` (.deb, .tar.gz). They are new: built and started on
  GitHub's ARM64 runner, not yet used on a device by us. Please report how they run.
- `tn5250-terminal-linux-amd64.tar.gz`: the binary with a desktop file and icon;
  `./install.sh` puts them under `~/.local` for the current user. Needs the distribution's
  `libgtk-4` and `libwebkitgtk-6.0` packages (Ubuntu 24.04+, Debian 13+; Arch:
  `webkitgtk-6.0`, Fedora: `webkitgtk6.0`).

Settings are kept in `~/.config/tn5250-terminal`; passwords in the desktop's secret
service (GNOME Keyring, KDE Wallet) through libsecret.

### Linux requirements

The Linux builds are dynamically linked against GTK 4 and WebKitGTK 6.0
(`libwebkitgtk-6.0.so.4`, `libjavascriptcoregtk-6.0.so.1`). The AppImage and the
`.tar.gz` do not bundle them: they come from your distribution. The `.deb` declares them,
so `apt` installs them. A session D-Bus is needed too (any desktop session has one; the
app prints `no D-Bus session bus` and exits when it is missing).

| Distribution | Install the libraries |
| --- | --- |
| Arch / Omarchy | `sudo pacman -S gtk4 webkitgtk-6.0` |
| Debian 13+ / Ubuntu 24.04+ | `sudo apt install libgtk-4-1 libwebkitgtk-6.0-4` |
| Fedora 40+ | `sudo dnf install gtk4 webkitgtk6.0` |

A machine that only has the older WebKitGTK 4.1 (`webkit2gtk-4.1`) cannot run the
released binary. Building from source with the `gtk3` tag (`go build -tags production,gtk3`)
targets webkit2gtk-4.1 and GTK 3 instead; the release does not ship that build.

**macOS 11+ (Intel and Apple silicon, one universal build)**

- `tn5250-terminal-macos-universal.dmg`: open and drag iOn to Applications.
- `tn5250-terminal-macos-universal.zip`: the same app, zipped.

The app is signed with a Developer ID and notarized by Apple, so it opens with a double-click.
A copy in a folder you can write to (Applications on an admin account) updates itself. Settings
are kept in `~/Library/Application Support/tn5250-terminal`; passwords in the Keychain.

`SHA256SUMS` lists the checksums of every file (`sha256sum -c SHA256SUMS`, or
`Get-FileHash <file>` in PowerShell).

### Check a download

- **Windows**: right-click the file > **Properties** > **Digital Signatures**; the list shows
  the signer and a timestamp. In PowerShell: `Get-AuthenticodeSignature <file>` must say
  `Valid`.
- **macOS**: `spctl --assess --type execute --verbose "/Applications/iOn.app"`
  must say `accepted` and `source=Notarized Developer ID`.
- **Any platform**: compare the file with `SHA256SUMS` of the same release.

### Already running an older, unsigned copy?

Help > Check for Updates (or the green ↓ button) installs the signed release over it; your
settings, saved sessions and passwords stay. A copy installed from the MSI is updated by
rolling out the new MSI. Releases up to 0.3.6 were not signed.

## Command line

Another program, a script or a shortcut can say which session to bring up:

```
tn5250-terminal [--tls] [--new] [--demo] [--session=NAME | NAME | host[:port]]
```

- `--session=NAME` (or `--session NAME`, `/session=NAME`, or just `NAME`): the saved connection of that name, with its own settings. Upper and lower case are the same; put a name with blanks in quotes. A host that a saved connection has works the same.
- `host[:port]` that no saved connection has: connect to it with the defaults. `--tls` asks for TLS (port 992 unless one is given).
- A session of that connection that is already open comes to the front; `--new` opens another one.
- `--demo` opens the built-in demo screen.
- When the app is already running, the line goes to its window: nothing starts twice.

Windows: `"%LOCALAPPDATA%\Programs\TN5250 Terminal\tn5250-terminal.exe" --session=NAME` (the folder the installer chose). macOS: `open -a "iOn" --args --session=NAME` (a copy that updated itself from 0.3.x is still `"TN5250 Terminal"`). Linux: `tn5250-terminal --session=NAME`.

## Troubleshooting

### Sign-on fails with CPF1120, but the user ID and password are right

The password probably contains a character that is not the same in every EBCDIC code page: `! @ # $ [ ] { } | \\ ^ ~` and the accented letters. The emulator sends the byte of the character in the session's code page; the host reads that byte with the CCSID of the sign-on job (`QCCSID`, or the user profile's CCSID), and at password level 2 or 3 it checks the password as those characters. When the two code pages differ, `!` typed under 037 arrives as:

| Host CCSID | `!` arrives as |
|---|---|
| 037, 1140 | `!` |
| 273, 1141 (Germany/Austria) | `Ü` |
| 500, 1148 (International) | `]` |
| 1142 (Denmark/Norway) | `€` (and `#` as `Æ`) |
| 1144 (Italy) | `é` (and `#` as `£`) |

It works the other way round too: a password set from a 037 session fails from a 273 session. Nothing on the screen shows it, because the password field does not display, and from IBM i 7.5 the host answers CPF1120 ("user does not exist or password not correct") for both cases. Each failed attempt counts toward `QMAXSIGN`, so do not keep guessing.

- Set **Host Code Page** (Settings > Connection) to the host's CCSID and connect again. Use the value your ACS session has for that host, or ask for `QCCSID`.
- After a failed sign-on with such a password, the app shows a one-time hint that names the characters and the code page in use.
- The workstation is announced with the keyboard type and character set that belong to the code page (`KBDTYPE` AGB for 273, INB for 500, and so on; the Keyboard type setting overrides it), so the virtual device matches the code page.
- A password made of letters, digits and `.`, `-`, `_` is the same in every code page and avoids the problem when you sign on from several systems.

## Building

Requirements: Node.js 22+, Go 1.27+, and the Wails v3 CLI
(`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`; `wails3 doctor` checks the rest).

```
npm ci
npm run check                  # typecheck, lint, tests
go test . ./internal/...
wails3 build                                   # build/bin/tn5250-terminal.exe (Windows), or the Linux/macOS binary
wails3 task windows:package INSTALL_SCOPE=user # per-user NSIS installer
wails3 task linux:build                        # needs libgtk-4-dev libwebkitgtk-6.0-dev
wails3 task darwin:package:universal           # needs Xcode command line tools; .app bundle
```

The release workflow (`.github/workflows/release.yml`) builds all of the above on a tag
and smoke-tests each package; a push to a `dry-run/*` branch does the same without
publishing.

`go run ./cmd/fakeifs` starts a local in-memory file server for trying the IFS browser
without an IBM i.

## License

MIT
