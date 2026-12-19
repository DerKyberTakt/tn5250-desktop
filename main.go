// iOn (formerly TN5250 Terminal): a native desktop shell around the TypeScript TN5250 engine and canvas UI.
package main

import (
	"embed"
	"io/fs"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:dist/desktop
var dist embed.FS

//go:embed build/appicon.png
var icon []byte

// mainWindow is the name of the first window; a second launch of the exe is forwarded to it.
const mainWindow = "main"

func main() {
	afterUpdate(os.Args[1:])
	name, err := parseProfile(os.Getenv(profileEnv))
	if err != nil {
		failStartup(err)
	}
	profile = name
	if err := checkSessionBus(); err != nil {
		failStartup(err)
	}
	assets, err := fs.Sub(dist, "dist/desktop")
	if err != nil {
		failStartup(err)
	}
	app := NewApp()
	wails := application.New(application.Options{
		Name:        "iOn",
		Logger:      errorLogger(os.Stderr),
		Description: "iOn for IBM i",
		Icon:        icon,
		Services:    []application.Service{application.NewService(app)},
		Assets:      application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:               profiled("io.github.derkybertakt.tn5250-desktop"),
			OnSecondInstanceLaunch: app.secondInstance,
		},
		OnShutdown: app.shutdown,
		// The hidden broker window runs the sessions: it must not quit the app on its own, and
		// its timers must not be throttled as a background page.
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: false},
		// ApplicationID: the id Wails derived from the name before the app was called iOn, kept so the
		// desktop entry, the single instance and the stored web data stay the same.
		Linux: application.LinuxOptions{ProgramName: "tn5250-terminal", ApplicationID: "org.wails.tn5250_terminal", DisableQuitOnLastWindowClosed: true},
		Windows: application.WindowsOptions{
			DisableQuitOnLastWindowClosed: true,
			AdditionalBrowserArgs:         []string{"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"},
			WebviewUserDataPath:           webviewDataPath(),
		},
	})
	app.attach(wails)
	app.newBrokerWindow()
	app.newWindow(mainWindow, windowTitle(), 1180, 800)
	if err := wails.Run(); err != nil {
		failStartup(err)
	}
}
