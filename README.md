<div align="center">

<img src="build/icon.png" width="84" height="84" alt="Flowplan logo">

# Flowplan Desktop

**Flowplan as an app for macOS, Windows and Linux.**

[Download](https://flowplan.org/download) · [Releases](https://github.com/yannicschuller/flowplan-desktop/releases) · [Flowplan](https://github.com/yannicschuller/flowplan) · [Documentation](https://docs.flowplan.org/operations#desktop-apps)

[![Français](https://translate.flowplan.org/api/badge?repo=flowplan-desktop&lang=fr)](https://translate.flowplan.org/c/flowplan-desktop/fr) [![简体中文](https://translate.flowplan.org/api/badge?repo=flowplan-desktop&lang=zh)](https://translate.flowplan.org/c/flowplan-desktop/zh) [![Polski](https://translate.flowplan.org/api/badge?repo=flowplan-desktop&lang=pl)](https://translate.flowplan.org/c/flowplan-desktop/pl) [![Português](https://translate.flowplan.org/api/badge?repo=flowplan-desktop&lang=pt)](https://translate.flowplan.org/c/flowplan-desktop/pt) [![Русский](https://translate.flowplan.org/api/badge?repo=flowplan-desktop&lang=ru)](https://translate.flowplan.org/c/flowplan-desktop/ru)  
Help translate on [translate.flowplan.org](https://translate.flowplan.org).

</div>

A slim [Electron](https://www.electronjs.org/) window around a Flowplan instance – like the desktop apps of Notion or Slack. All data stays on the server; the app remembers the addresses (several instances as [profiles](#profiles)) and the window, has native menus (in German, English, French, Polish, European Portuguese, Russian or Simplified Chinese, following the system language), opens links to other sites in the default browser, shows its own page without a connection and updates itself. It shows [notifications](#notifications) of the inbox as system notifications with the unread count on the app icon – also while the window is minimised or hidden. Around the window: a [right-click menu](#right-click-menu-and-spelling) with spelling suggestions, [quick capture](#quick-capture) from any app with a global shortcut, a [tray or menu bar icon](#tray-and-menu-bar-icon) with today's tasks, [`flowplan://` links](#links-to-pages-flowplan) to pages, [pages in windows of their own](#pages-in-windows-of-their-own), [files dropped on the app](#files-dropped-on-the-app), [launch at login](#launch-at-login), [printing and PDFs](#printing-and-pdf) and [updates](#updates) that show their progress without interrupting. Voice notes work: the instance may use the microphone (never the camera, and the screen only for [system audio of meeting notes](#system-audio-for-meeting-notes)). Offline use and keyboard shortcuts of the web app work unchanged: with **Settings → Data → Offline use** switched on in the app, it opens the stored copy from the instance's service worker without a connection, and its own offline page only appears when there is no copy ([`fallback.js`](fallback.js)). The instance may ask for persistent storage (`navigator.storage.persist()`), so Chromium does not clear the copy when the disk runs low – granted, and answered in permission checks, only for the active profile's own instance (with a Flowplan server newer than 0.11.0, which also keeps up to 2 GB of record contents and files offline in the app by default).

Flowplan itself – every new feature – arrives with the server and needs no app update. This app only changes when the window around it does.

> **Optional: Apple Intelligence on the Mac.** On a Mac with macOS 26, Apple silicon and Apple Intelligence switched on, Flowplan's AI features can use Apple's on-device model – prompts and answers never leave the Mac. It is entirely optional: switch it off under **Settings → Apple Intelligence (optional)** and the app never starts the model and the instance cannot reach it. [Details below](#apple-intelligence-on-the-mac-optional).

## Download

[flowplan.org/download](https://flowplan.org/download) detects your system and starts the download of the latest version. All files are in the [latest release](https://github.com/yannicschuller/flowplan-desktop/releases/latest):

| System | File | Architectures |
| --- | --- | --- |
| macOS 12 or newer | `Flowplan-<version>-mac.dmg` (`.zip` for updates) | Apple Silicon and Intel in one app |
| Windows 10 or newer | `Flowplan-<version>-windows-setup.exe`, or the `.zip` without installing (`Flowplan-<version>-windows-<arch>.zip`) | x64 and ARM in one installer |
| Linux | `Flowplan-<version>-linux-<arch>.AppImage`, or the `.tar.gz` | x64 and ARM |

The Windows setup asks whether to install for you alone (no administrator rights) or for everyone on the computer, and lets you pick the folder – another drive too (**Choose Install Location**; the default is `%LOCALAPPDATA%\Programs\Flowplan`, or `Program Files` for everyone). Updates install into the folder chosen then, without asking again. The `.zip` runs from any folder (a USB stick, drive D) and is never turned into an installation: it does not update itself, the app offers the new `.zip` instead (see [Updates](#updates)).

On first start the app always asks for the address of the Flowplan instance, suggesting `https://app.flowplan.org` (HTTPS; `http://localhost` for local tests). More instances are added as profiles (below). Managed installations suggest their own address with `--server=<URL>` or the environment variable `FLOWPLAN_SERVER`; the first start still shows it for confirmation.

The app only accepts a real Flowplan instance: its health check (`/api/health`) must answer as Flowplan, and the address must not redirect to another site. The setup page tells apart an address that cannot be reached, an untrusted certificate, a proxy or VPN that asks for a sign-in first (HTTP 401/403), a server error, a web page that is something else and a server without Flowplan.

### Nix and NixOS

The AppImage expects the file system of a usual Linux distribution and does not start on NixOS as it is. This repository is also a flake that packages the AppImage of the current release for `x86_64-linux` and `aarch64-linux` ([`flake.nix`](flake.nix), [`nix/package.nix`](nix/package.nix), flowplan#783): `appimageTools` runs it in an FHS environment, with the command `flowplan`, a desktop entry `flowplan.desktop` – so `flowplan://` links (sign-in, [links to pages](#links-to-pages-flowplan)) open the app – and icons.

```sh
nix run github:yannicschuller/flowplan-desktop              # try it without installing
nix profile add github:yannicschuller/flowplan-desktop      # install for your user (older Nix: nix profile install)
nix profile upgrade flowplan-desktop                        # later: the newest release
```

In a NixOS configuration as a flake input (Home Manager: the same package in `home.packages`):

```nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flowplan-desktop = {
      url = "github:yannicschuller/flowplan-desktop";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { nixpkgs, flowplan-desktop, ... }: {
    nixosConfigurations.my-computer = nixpkgs.lib.nixosSystem {
      modules = [
        ./configuration.nix
        ({ pkgs, ... }: {
          environment.systemPackages = [
            flowplan-desktop.packages.${pkgs.stdenv.hostPlatform.system}.default
          ];
        })
      ];
    };
  };
}
```

With `nixpkgs.overlays = [ flowplan-desktop.overlays.default ];` it is `pkgs.flowplan-desktop` instead.

The flake follows the GitHub releases: once a release is published, the release workflow writes its version and the hashes of its AppImages into [`nix/release.json`](nix/release.json) (see [Releasing](#releasing)). `nix flake update flowplan-desktop` and a rebuild (or `nix profile upgrade`) bring the new version. The app does not update itself there – it cannot replace files in the read-only Nix store: the package sets `FLOWPLAN_UPDATES_MANAGED_BY=Nix`, so the app never checks for or downloads updates, and **Nach Updates suchen …** says that updates come through Nix. Versions up to 1.3.16 do not know the variable yet; they only point to the download page when a new version exists and never replace themselves. [Launch at login](#launch-at-login) starts `flowplan` from the `PATH` (`FLOWPLAN_LAUNCH_COMMAND=flowplan`), not the store path, which changes with every update. Other packages (a distribution's, Flatpak) can set the same two variables.

### Self-signed certificates and private CAs

Every request to an instance – the check while adding it, the window, the API the app asks itself (quick capture, tray), notifications, signing out – goes through **Chromium's network stack** with the profile's session, never Node's `fetch` with its own CA list. So a private CA or certificate installed in the system's trust store (macOS Keychain, Windows certificate store, on Linux the NSS database `~/.pki/nssdb`) just works, as in Chrome.

A certificate the system does not trust (self-signed, unknown CA) can be trusted for one profile ([`certificates.js`](certificates.js)): while adding the instance a dialog shows host, subject, issuer, validity and the SHA-256 fingerprint with **Diesem Zertifikat vertrauen** / **Abbrechen** (Cancel is the default). Trusting it pins exactly that certificate (its SHA-256 fingerprint) for that host in that profile – stored with the profile in `config.json` (`certificate`) and checked again when read. The profile's session (`session.setCertificateVerifyProc`) then accepts:

| | |
| --- | --- |
| A certificate the system trusts | as always, also on a pinned host – a pin adds trust, it never takes any away |
| The pinned certificate on the pin's host | yes, also when its names do not cover the host (the pin binds it to the host itself; the dialog says so before) |
| The pinned certificate on another host, in another profile or the health check of another address | no – never a blanket "ignore certificate errors" |
| The pinned certificate when expired, not yet valid (a minute of grace for clocks) or revoked | no, with a message; an expired certificate is not offered for trust either |
| Another untrusted certificate on a pinned host | no – a warning names the old and the new fingerprint, with **Neuem Zertifikat vertrauen** / **Abbrechen** (like SSH host keys). The page only loads once trusted. |

Chromium keeps every verdict for a while (a new verify proc, closed connections or cleared caches do not change that). So the request waits while the dialog is open, and the answer is the verdict Chromium keeps; the health check uses a new in-memory session for every check. When trust changes after a verdict was kept – trusting after **Erneut versuchen** on the offline page, or **Zertifikat nicht mehr vertrauen** under **Profile verwalten …** (which shows the pinned fingerprint) – the app restarts. Update checks and downloads (GitHub) are unchanged.

Only the app's own pages (setup, profiles, offline, sign-in, settings, quick capture, the screen region overlay, the update toast, the quick capture hint) can talk to the app: the bridge `window.flowplanDesktop` exists on `file:` pages alone, every call is checked against the page it comes from ([`guards.js`](guards.js)). The instance itself gets one tiny bridge, `window.FlowplanDesktop`, on the pages of the window profile's own origin only, answered only for the main frame of that origin in that profile's session: `platform`, `version`, `notifications.enabled()` / `setEnabled()` / `refresh()`, `spelling.check(word)` (answered by the spell checker inside the page, no message to the app) and `spelling.addWord(word)` (one word, checked again), `openWindow(url)` (a page of the same instance, never an endpoint or another site) and – only on a Mac with the [on-device model](#apple-intelligence-on-the-mac-optional) switched on – `ai`. It cannot read files, open other sites in the window or hand anything but `http(s)`/`mailto` addresses to the system. Files dropped on the window that the page does not take itself reach the app only from real drops by the person (`isTrusted`, paths from the disk), and nothing is read before the person confirmed where they go. And only the active profile's instance, its sign-in and the identity provider it hands over to may open inside the window – any other address goes to the browser, even one that merely contains `/api/auth/` or belongs to another profile.

### Custom HTTP headers (Cloudflare Access, Pangolin)

An instance behind Cloudflare Access, Pangolin or another proxy that asks for a sign-in before Flowplan answers the app with the proxy's sign-in page (flowplan#860). A profile can carry up to ten custom HTTP headers that the proxy accepts instead – a Cloudflare Access service token (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) or a Pangolin access token (`P-Access-Token-Id`, `P-Access-Token`): under **Erweitert** / **Advanced** on the setup page when adding the instance, or **Header bearbeiten** / **Edit headers** under **Profile verwalten …** ([`custom-headers.js`](custom-headers.js), [`pages/headers-editor.js`](pages/headers-editor.js)).

| | |
| --- | --- |
| **Where they go** | The profile's session adds them in `session.webRequest.onBeforeSendHeaders` to every request whose origin is exactly the profile's instance (scheme, host, port; its `wss:`/`ws:` WebSockets count as its `https:`/`http:` origin): the window's pages and their fetches, quick capture, the tray, notifications, signing out, and the health check while adding (in its own session). Never to another host – not the identity provider, not GitHub's update checks (electron-updater has a session of its own), not another profile's instance, also when two profiles share one. A request's own headers win. |
| **Names** | HTTP tokens only. Refused: what Chromium and the network stack decide (`Host`, `Cookie`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Origin`, `Referer`, `User-Agent`, `Sec-*`, `Proxy-*` …), what the app's requests send (`Content-Type`, `Accept`, `Idempotency-Key`, `Cache-Control`), what proxies set (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`) – and `Authorization`: Flowplan reads it itself (API tokens, the mobile app's device token), so a proxy's Basic auth there would reach the instance as well; Cloudflare Access and Pangolin have headers of their own. The same list as the mobile app's. |
| **Values** | One line of visible ASCII. Kept in `custom-headers/<profile id>.json` in the app's user data folder, encrypted with safeStorage (Keychain, DPAPI, libsecret/KWallet); without a key store on Linux only by the file's permissions (0600), which **Profile verwalten …** says. Never in `config.json`, never logged; the app's pages get the names only – a saved value stays when its field is left empty. Removing the profile removes them. |
| **The check** | Adding an instance sends them with the health check. A redirect of `/api/health` to another site and another path (Cloudflare Access to `<team>.cloudflareaccess.com`, Pangolin to its dashboard) or a 401/403/407 without Flowplan's answer says **Die Instanz antwortet mit einer Anmeldeseite eines Proxys – trag unter Erweitert die Header ein, die dein Proxy erwartet.** Saving changed headers asks the instance again and shows the answer next to them. |
| **Not covered** | Signing in with a passkey or SSO in the browser (macOS, Linux; see below) is the browser's request, without the headers: it works when the proxy lets a browser in with its own sign-in; with service tokens only, sign in with e-mail and password in the window (on Windows also with a passkey in the window). |

## Profiles

The app can keep several instances, for example **Work – flowplan.company.com** and **Private – notes.example** ([`profiles.js`](profiles.js)):

| | |
| --- | --- |
| **Switch** | Menu **Profile** / **Profiles** (in the *Flowplan* menu on macOS, under *File* on Windows and Linux), **Nächstes Profil** / **Next Profile** with ⇧⌘P or Ctrl+Shift+P, the Dock menu on macOS, the jump list on Windows, or `--profile=<id or name>` on the command line (Linux launchers, scripts). |
| **Add** | **Profil hinzufügen …** / **Add Profile…**: address and an optional name (default: the host). The address is checked like on first start. Two profiles may point to the same instance, e.g. for two accounts. |
| **Rename, remove** | **Profile verwalten …** / **Manage Profiles…**, also reachable from the offline page. Removing asks first, signs out of the instance and deletes everything the profile stored on this computer. |

Each profile has its **own Electron session** (partition `persist:profile-<id>`): cookies, the service worker's offline copy, IndexedDB and caches never mix, not even for two profiles on the same instance. A sign-in through the browser that was started in one profile is dropped when you switch, the window only lets the active profile's instance (and its identity provider) in, and permissions are granted only to the instance of the profile that owns the session. With more than one profile the window title names the active one. Switching keeps the window where it is (size, place, maximised or full screen) and shows no hard cut: the window fades to the app's background with the target profile's name and the new profile's page appears from under it once it has drawn – about a fifth of a second, without the fades when the system reduces motion ([`switch-cover.js`](switch-cover.js), [`pages/switch.html`](pages/switch.html)). The same picture covers the window at the app's start until the instance's page has loaded, so the window comes at once instead of after the first paint. The Flowplan mark on it moves (flowplan#851): at the start its plan settles and its two layers stack one after the other, between two profiles – and on the setup page while it connects, on the offline page while it tries again – the layers flow; with reduced motion it stands still (CSS keyframes in [`pages/style.css`](pages/style.css) `.mark`).

The main window's size and place are remembered in `config.json` (`window`): its normal size – never the one of a minimised or full-screen window – plus whether it was maximised or full screen. At the next start they are checked against the screens there are now ([`window-state.js`](window-state.js)): a place no screen shows (an external monitor unplugged) or a size that is too small opens the window centred on the main screen at the default size, a window larger than its screen is shrunk to it.

`config.json` keeps `profiles` and `activeProfile`. The single address of version 1.0.4 and older becomes the first profile automatically and keeps the default session, so you stay signed in and the offline copy remains; `server` still mirrors the active profile for older versions. Everything read from the file is checked again: only `http(s)` origins, plain ids, and the session is derived from the id, never taken from the file.

While the apps are not signed and notarized, macOS blocks the first launch: from macOS 15 allow it under **System Settings → Privacy & Security → Open Anyway** (up to macOS 14, right-click → **Open** is enough); if macOS says the app is "damaged", `xattr -dr com.apple.quarantine /Applications/Flowplan.app` removes the quarantine flag. Signing and notarization (below) make this go away. Windows shows SmartScreen (**More info → Run anyway**), and AppImages need to be made executable (`chmod +x Flowplan-*.AppImage`).

## Notifications

Flowplan delivers system notifications through Web Push, which Electron does not have (there is no push service behind `pushManager.subscribe`). The app therefore asks the instance itself, like the desktop apps of Slack or Notion ([`notifier.js`](notifier.js), decisions in [`notifications.js`](notifications.js)):

| | |
| --- | --- |
| **What is asked** | `GET /api/notifications` of the profile's own instance (Flowplan newer than 0.6.0), with the profile's own session – its cookies, no token, nothing new stored on the server. The answer is what the inbox shows: the line in your language, the record title, where it leads, the unread count and whether **push** is on for that kind in **Settings → Notifications** – only those kinds pop up, all unread ones count on the badge. |
| **When** | Every minute while the app runs – also with the window minimised or hidden, and on macOS after closing the window, as long as the app stays in the Dock. After errors it waits longer (doubling up to 15 minutes), every 5 minutes while signed out, every 30 minutes against an older instance without the endpoint. It pauses while the computer sleeps or is offline and asks again on waking. The web app asks for a quick update after every change (reading a notification clears the badge within seconds). Flowplan's inbox has no live channel of its own (it polls too), so there is nothing faster to listen to. |
| **What shows** | Each new unread notification once: the inbox line as title, the record (and with several profiles the profile name) below – no more than the inbox shows. More than three at once become one notification that opens the inbox. Nothing pops up for the profile whose window is in front (its inbox is in view). What was there before the first answer – a new profile, a new installation – only becomes known; the ids seen are kept per profile in `config.json` (`notificationState`), so a restart shows nothing twice. |
| **Click** | Brings the window to the front, switches to the notification's profile if needed and opens its page. Only an address of that profile's own instance is opened; anything else leads to the instance's start page. |
| **Badge** | The unread count of the watched profiles: on the Dock icon (macOS), the launcher (Linux, where the desktop supports counts, e.g. Unity or KDE) and as a red dot on the taskbar button with the count as its description (Windows). It clears at 0. |
| **Settings** | Menu **Mitteilungen** / **Notifications** (in the *Flowplan* menu on macOS, under *File* on Windows and Linux): **Mitteilungen anzeigen** / **Show Notifications** (on by default; off stops asking and clears the badge), **Nicht stören** / **Do Not Disturb** for one hour or until 8 o'clock tomorrow (keeps asking and updating the badge, but shows nothing – also not afterwards), and **Alle Profile** / **All Profiles** (default: the active profile only). Saved in `config.json` (`notifications`). In the app, **Settings → Notifications** of the web app shows that the desktop app handles notifications, with the same on/off switch, instead of Web Push. |

Windows and Linux keep their behaviour: closing the window quits the app, so notifications arrive while it runs (minimised is fine) – unless the [tray icon](#tray-and-menu-bar-icon) is switched on, which keeps the app running without a window. On Windows, notifications need the app's id (`app.flowplan.desktop`), which the installer gives its shortcut; the ZIP without installing may show none. `FLOWPLAN_NOTIFICATION_INTERVAL=<seconds>` (at least 2) scales every wait, for tests and managed installations.

## Handoff (macOS)

The window offers the page it shows to your iPad and iPhone (and other Macs) – same Apple Account, Handoff on in the system settings: the Flowplan icon in the iPad's Dock or app switcher opens the page in the Flowplan app, without the app the device's browser opens it. The other way round, a page open in the iPad or iPhone app appears on the Mac's Dock and opens here – in the profile of its instance (the window switches profile like a clicked notification); pages of an instance without a profile open in the browser. Only pages of the profile's own instance are offered, never the app's own pages or `/api/` addresses ([`handoff.js`](handoff.js), activity type `app.flowplan.page`, declared under `NSUserActivityTypes` in `package.json` → `build.mac.extendInfo`).

Handoff works only between apps of the **same Apple Developer team**: the signed releases (Developer ID of team `V7N2K54KJN`, the team of the iOS app) – not `npm start` or unsigned builds. Should macOS not offer the app's pages although both are signed, add a Developer ID provisioning profile for `app.flowplan.desktop` (`mac.provisioningProfile`) and the entitlements `com.apple.application-identifier` = `V7N2K54KJN.app.flowplan.desktop` and `com.apple.developer.team-identifier` = `V7N2K54KJN` to `build/entitlements.mac.plist` – the [Touch ID profile](#passkeys-with-touch-id-on-macos) (`MAC_PROVISIONING_PROFILE`) brings exactly these with it.

## Right-click menu and spelling

A right click shows a native menu ([`context-menu.js`](context-menu.js)): the spell checker's suggestions for a misspelled word and **Zum Wörterbuch hinzufügen** / **Add to Dictionary**, cut, copy, paste, **Als reinen Text einsetzen** / **Paste as Plain Text**, select all; for a link **Link im Browser öffnen**, **Link-Adresse kopieren** and – a page of the same instance – **Link in neuem Fenster öffnen**; for an image **Bild kopieren** and **Bild sichern unter …**; **„…“ nachschlagen** / **Look Up** on macOS; **Rechtschreibung** / **Spelling** with the languages German, English, French, Polish, Portuguese (Portugal) and Russian (any of them, at least one; German, English and French unless chosen otherwise; also under *Edit* and in the settings, saved in `config.json`) – Chromium has no Hunspell dictionary for Chinese (and the macOS spell checker does not check it either), so in the Chinese UI the list keeps these languages with their names translated; **Element untersuchen** only outside the packaged app.

Flowplan's editor has its own right-click menu for text. It calls `preventDefault` on `contextmenu`, and Chromium then does not ask the app for a menu at all – Electron emits no `context-menu` event (checked by `test:app`), so the native menu never appears on top of the editor's. Inside the editor the spelling suggestions come through the bridge instead: a Flowplan server with this feature asks `window.FlowplanDesktop.spelling.check(word)` on a right click and puts the suggestions and **Zum Wörterbuch hinzufügen** at the top of its own menu. Shift + right click in the editor keeps the native menu, as in the browser.

## Quick capture

**Ctrl+Shift+Space** (⇧⌘Space on macOS) opens a small window above every other app – also while Flowplan's window is minimised, hidden or (macOS, or with the tray icon) closed ([`capture.js`](capture.js), [`pages/capture.html`](pages/capture.html)). The full user guide is [Quick capture (desktop)](https://docs.flowplan.org/desktop-capture) in the documentation.

| Key | |
| --- | --- |
| **Enter** / **Shift+Enter** / **Esc** | save / new line / close (an open list first; the text stays as a draft) |
| **Tab**, then type, **↑↓**, **Enter** | choose the target; **Alt+↑/↓** steps through targets without the list |
| **Mod+Shift+V** | paste the clipboard; a link gets its title |
| hold **Mod+Shift+R** (or **Hold to talk**) | voice note |
| **↓** in the empty field | **Zuletzt erfasst** / **Recently captured** |

- **Targets** ([`capture-targets.js`](capture-targets.js)): the inbox (default – the person's capture database), any database they may add records to, today's journal entry (appended; the day is created when missing) or a page (appended as a block). The list comes from the instance (`GET /api/capture/targets`); recently used targets first, remembered per profile in `config.json` (`captureRecent`, ids only). **End-to-end encrypted spaces are never targets**: the server cannot write into them and the capture window has no keys (it is not the web app) – the instance leaves them out and counts them, the picker says why. Journals behind a PIN are left out too.
- **Shorthand**: "Angebot schreiben morgen 15 Uhr #kunde @anna !hoch" shows as chips under the text – `Fällig: Di., 27. Okt., 15:00`, `Tags: Kunde`, `Zuständig: Anna Schmidt`, `Priorität: Hoch`. The instance reads it (`POST /api/capture/preview`, one parser for every client, German, English and French: `heute/today/aujourd'hui`, `morgen/tomorrow/demain`, weekdays, `in 3 Tagen`, `next week`, `24.12.`, `12/24`, `le 5 novembre`, `15 Uhr`, `3pm`, `15h`; `#tag` → an option of a multi-select; `@name` → a person property when exactly one member matches; `!hoch/!high/!haute`, `!1`–`!4`, `!!!` → a priority select; with the Chinese UI the app asks for the English reading, e.g. `写报价 tomorrow 3pm #客户 !high`) and maps it only onto properties the target has; the rest stays text. **×** on a chip keeps that text as typed (its id goes along as `literal`). The text is sent as typed and read again when it is saved – with the capturing computer's day and time zone, so a queued capture keeps its meaning. Offline there are no chips (the window says that the shorthand is read on sending).
- **Linked records and any property** (Flowplan 0.13.0, #821): `>Title` links a record of one of the target's relation properties – `>094 - Højkant`, or `>Projekt: 094 - Højkant` to name the property; the instance matches the longest title after `>` (case and accents aside), else a unique start or part of one, and only among records the person may read. When it may mean several records the chip stays text and offers them; picking one takes its text out and sets the record. **+ Eigenschaft** / **+ Property** next to the chips lists the target database's properties the person may set (`GET /api/capture/fields`: relation, select, multi-select, person, date, number, checkbox, text, URL, e-mail, phone – never computed, hidden or read-only ones) and sets a value with a small picker – a relation's records are searched on the instance (`GET /api/capture/records`). Each value is a chip with **×**; they go with the save as `fields` and the instance checks them again with the person's rights (what it did not take is named in the toast). [`capture-fields.js`](capture-fields.js) checks what the instance answers before the window sees it. Older instances: no button.
- **As a task for today**: the first line becomes an open task – due today or on the parsed day, assigned to the person capturing or the parsed person – so it shows under *My tasks* and in the tray. Into today's journal entry or a page it is a task item of that day. The choice is **remembered per target** (`config.json` `captureTask`, ids only, per profile; *(remembered)* beside the box): tick it once for the journal and every capture there is a task until you untick it, while the inbox or a notes page keep their own choice; saving does not clear it. A quick action's preset decides for its own window. Where the instance's preview says a target is always a task (`task` in `POST /api/capture/preview` – the person's own page *Aufgaben*/*Tasks* of My tasks, Flowplan 0.12.5 and later), the box is ticked and disabled with *(always here)*. Removing a profile drops its `captureRecent` and `captureTask`.
- **Clipboard and links**: **Mod+Shift+V** or **Paste**. A single `http(s)` address becomes a link chip with title, provider and description from the instance's own link preview (`GET /api/embed`, fetched server-side with its SSRF protection) – the app never fetches the URL itself. Saved into the database's URL property and as a link card.
- **Files**: dropped on the window (real drops only) or chosen with **Attach…** – images, PDFs, Markdown and text with the same checks as [files dropped on the app](#files-dropped-on-the-app) ([`files.js`](files.js): extension and content, 50 MB / 5 MB, at most 10); a list with **×** under the text. Images and PDFs go into the record's files property and its text, Markdown and text become text.
- **Screen region** ([`screen-capture.js`](screen-capture.js)): **Region**. macOS: `screencapture -i -x` into a file in the user data folder (`capture-tmp/`), read and deleted at once; it needs the screen recording permission – `systemPreferences.getMediaAccessStatus("screen")` says when it is missing, the window explains and opens *System Settings → Privacy & Security → Screen & System Audio Recording*. Windows and Linux: `desktopCapturer` takes the screen under the pointer and a frameless overlay ([`pages/region.html`](pages/region.html)) lets you drag the region (Enter: the whole screen, Esc: cancel), cropped at the display's scale. Under Wayland the desktop's portal asks first and may offer a window instead; whatever it hands over is used.
- **Voice note**: hold **Hold to talk** (pointer captured, so a layout shift does not stop it) or **Mod+Shift+R**. `MediaRecorder` in the window (WebM/Opus); on macOS the app asks with `systemPreferences.askForMediaAccess("microphone")` (`NSMicrophoneUsageDescription` and the `com.apple.security.device.audio-input` entitlement for the hardened runtime are in the build). The window's own in-memory session (`flowplan-capture`) grants the microphone alone, only to the capture page ([`guards.js`](guards.js) `capturePermissionAllowed`) – never the camera or the screen. Online with a transcription service on the instance (`POST /api/transcribe` into the target's page) the transcript becomes the text; otherwise the recording is attached and the instance transcribes it when it is saved if it can. Offline the audio waits in the queue.
- **AI suggestion** (optional): **Suggest** asks for target database, title and properties – from the instance's AI (`POST /api/ai/capture/suggest`, the *AI actions* feature) or, on a Mac with macOS 26 and Apple Intelligence (and the setting on), from the on-device helper of [`device-ai.js`](device-ai.js): the instance builds the prompt, the Mac answers it, the instance checks the answer (`POST /api/ai/capture/check`). Shown as chips with ✓ and ×, never applied by themselves; missing when the administration or the person switched AI off.
- **Offline queue** ([`capture-queue.js`](capture-queue.js), [`capture-store.js`](capture-store.js)): when the instance cannot be reached the capture – text, target, chips removed, link, files – goes into a queue per profile in the user data folder (`capture/<profile>.json`), **encrypted with Electron `safeStorage`** (Keychain, DPAPI, Secret Service/KWallet). Linux without a key store (`basic_text`) counts as none: the file is then plain JSON with mode 0600, and the settings say so. Sent by itself: on `powerMonitor` resume/unlock, when `net.isOnline()` comes back, and otherwise with backoff (5 s, 15 s, 30 s, 1, 2, 5, 10 min, then every 15). Every capture has its **Idempotency-Key** and a fixed multipart boundary from the start, so every attempt is byte for byte the same request and the instance applies it once (an answer lost on the way is answered from its store). Refused for good (4xx) it stays as "needs attention" with **Copy** and **Discard** – never dropped. The count shows in the window, the tray (**{n} waiting for a connection – send now**) and the settings. A file that cannot be decrypted is kept aside (`….unreadable`), never overwritten.
- **After saving**: a toast "✓ Saved to …" with **Open** (the record or page in the main window) and **Undo** for ten seconds ([`capture-history.js`](capture-history.js)): a record to the trash, appended blocks removed while unchanged (`POST /api/capture/undo`), a queued capture taken out of the queue. Then the window goes unless a new capture started. **Recently captured** (the last 20 per profile, title, target, time, open) is in the window (↓ in the empty field) and in the tray (the last 8); stored with the queue, encrypted.
- **Quick actions** ([`capture-actions.js`](capture-actions.js)): more global shortcuts that open the window preset – **Aufgabe/Task** (as a task), **Journal-Eintrag/Journal entry** (today's journal), **Lesezeichen/Bookmark** (the clipboard's link with its title), **Besprechungsnotiz/Meeting note** (a record from a chosen database's template), **Notiz/Note**. Managed under **Settings → Quick actions** (name, target, template, as a task, shortcut, try, remove); none is registered until it has a shortcut – after the update only the main shortcut is on. A shortcut held by another app is reported per action; one shortcut belongs to one action and never to the main one. At most eight.

It saves with the **active profile**'s own session (`POST /api/capture/save`, JSON or multipart) through [`instance-api.js`](instance-api.js): its cookies, the instance's own origin, no token. An instance without these endpoints (Flowplan 0.7.0 and older) gets the previous behaviour – text and *As a task* into the inbox through `capture.record` – and the window says that targets, links and files need a server update. Signed out it says so and keeps the text. The shortcut is changed, reset or switched off in the [settings](#settings), switched on and off under *File* (**Tastenkürzel … in jeder App**); one that another app already holds is reported (settings page, setup step, a notification at start) and not taken. **Schnell erfassen …** / **Quick Capture…** is also in the *File* menu and the tray. On Linux under Wayland, global shortcuts depend on the desktop; the menu and tray entries always work. The window's channels (`flowplan:capture-*`) answer only the capture window's own page, the region overlay's only the overlay (`fromWindow` in [`guards.js`](guards.js)).

### First run and the one-time hint

After the first instance is added and signed in (its `/api/bootstrap` answers), the setup page shows one more step, **So soll Flowplan auf diesem Computer laufen** / **How Flowplan should run on this computer** ([`onboarding.js`](onboarding.js), `pages/setup.html?step=desktop`): **Schnell erfassen aktivieren** with the shortcut (change it; **Jetzt ausprobieren** opens the window; a shortcut another app holds is reported and the previous one stays), **Symbol in der Menüleiste / im Infobereich**, **Beim Anmelden am Computer starten** and **Minimiert / im Hintergrund starten** (only with launch at login). The switches start as this system's settings defaults, are the settings themselves (no second store), can all be skipped, and the step says they can be changed later in Settings.

People who used the app before and never captured get one non-modal hint in the lower left corner of the main window ([`hint.js`](hint.js), [`pages/hint.html`](pages/hint.html)): **Neu: Schnell erfassen mit {shortcut}** with **Ausprobieren**, **Einstellungen** and ×. After closing it, a button or the first capture it never comes back (`config.json` `onboarding`).

## Tray and menu bar icon

A setting – on by default in the macOS menu bar, off on Windows and Linux ([`tray.js`](tray.js)). Its menu: **Schnell erfassen …** (with **{n} warten auf Verbindung – jetzt senden** while captures wait and **Zuletzt erfasst** with the recent captures), **Heute** / **Today** with the open tasks of the active profile that are due today or overdue (from the instance's *My tasks*, read again every five minutes, after a capture and when a window comes to the front; a click opens the task's page), the unread notifications (opens the inbox), **Flowplan öffnen**, the profiles, **Neu starten und auf … aktualisieren** once an update is ready, **Einstellungen …** and **Beenden**. On macOS it is a template image (`build/trayTemplate.png`, `@2x`) that the system draws light or dark to match the menu bar; Windows and Linux show the app icon (a click opens the window, the menu is on right-click).

On Windows and Linux the tray icon keeps the app running when the window is closed – notifications and quick capture go on; **Beenden** in its menu quits. Tray icons look and behave differently on every Linux desktop (GNOME needs an extension such as AppIndicator); that is why it is off there by default.

## Links to pages (`flowplan://`)

`flowplan://` was registered for the [sign-in hand-off](#signing-in-with-passkeys-and-sso); it now also opens pages ([`deep-links.js`](deep-links.js)):

```text
flowplan://open?instance=https://flowplan.example.com&page=<id>[&row=<id>][&thread=<id>]
flowplan://open?url=https://flowplan.example.com/%23page=<id>
flowplan://open/flowplan.example.com?page=<id>
```

The page opens in the profile of its instance (the active profile when it points there, otherwise the first one), like a clicked notification. A link to an instance without a profile **asks first** – **Hinzufügen und öffnen** (after the same check as on the setup page: a real Flowplan, no redirect), **Im Browser öffnen** or **Abbrechen** – the app never opens an origin the person did not agree to. Only `https` origins (`http` on `localhost` for tests) and pages of them count; no credentials, no `/api/` addresses, nothing else. The app holds a single-instance lock: macOS delivers links as `open-url`, Windows and Linux start a second instance with the link, which hands it to the running one. A Flowplan server with this feature offers **In Desktop-App öffnen** / **Open in desktop app** in a page's actions in browsers on computers (not inside the desktop app, not in the mobile apps). On Linux the scheme needs the desktop file, as for the sign-in.

## Pages in windows of their own

**Seite in neuem Fenster öffnen** / **Open Page in New Window** (*File* and *Window*, ⇧⌘N / Ctrl+Shift+N), Shift-, middle- or Ctrl-click on a link of the instance, **Link in neuem Fenster öffnen** in the right-click menu, and **In neuem Fenster öffnen** in the web app's page menu (through `window.FlowplanDesktop.openWindow`) open a page of the instance in another window ([`page-windows.js`](page-windows.js)). It has the profile's session and every rule of the main window (navigation, links in the browser, the right-click menu, Handoff). Which windows are open, with size and place, is remembered per profile in `config.json` (`pageWindows`, at most twelve) and restored when the profile opens again – also after quitting; switching to another profile closes them and brings back that profile's own. Only pages of the profile's own instance are remembered and restored.

### The marketplace window

**Im Marketplace veröffentlichen …** hands the template to the marketplace's submit page by `postMessage`, which needs `window.opener` – the system browser has none. So the instance's main frame arms its window with `window.FlowplanDesktop.armMarketplaceWindow(origin)` (its configured marketplace, by default `https://marketplace.flowplan.org`; `marketplaceWindow: true` says the app can) right before `window.open`, and that one call – that origin, within ten seconds, once – opens in a window of the app ([`marketplace-window.js`](marketplace-window.js)). It has no preload and no bridge, is sandboxed with context isolation, and only the marketplace's origin and GitHub's sign-in (`github.com`) open inside it; other links and every `window.open` from it go to the browser, downloads ask where to save. Chromium keeps an opener only within one session, so the window uses the profile's persistent session – the marketplace sign-in lasts, and the instance's permissions never apply to it. Every other link to the marketplace (browsing, **In Flowplan öffnen** there) stays in the browser. Needs a Flowplan server newer than 0.9.4; with older desktop apps the server saves the package as a file and opens the submit page in the browser to upload it.

## Back and forward

The web app has its own back and forward – the arrows at the top left, ⌘[ / ⌘] or Alt+← / Alt+→ – through the pages and views opened in the window. The app adds **Zurück** / **Back** and **Vorwärts** / **Forward** in the *Navigation* menu (⌘[ / ⌘] on macOS, Alt+← / Alt+→ on Windows and Linux), the trackpad's swipe on macOS (Electron's `swipe` event: *Swipe between pages* in System Settings → Trackpad → More Gestures set to *Swipe with two or three fingers* – a three-finger swipe then goes back or forward) and the mouse's side buttons (`app-command` on Windows and Linux). They go through the page's own history over the bridge (`window.FlowplanDesktop.history`: the page reports whether there is a step – the menu items follow – and the app sends `back` or `forward`); a page without it (the app's own pages, an older instance) goes through the window's history.

## Developer tools

When a page of the instance breaks (a blank window, a frozen editor), its developer tools show why: **Ansicht → Entwicklerwerkzeuge** / **View → Developer Tools**, or **Ctrl+Shift+I** on Windows and Linux (**⌥⌘I** on macOS). On Windows and Linux the menu bar is hidden until you press **Alt**. They open Chromium's panel for the window in front (the main window, a page in its own window, the settings) and close it again with the same keys. The **Console** tab lists the page's errors in red – copy them, together with the app's version (shown in *Settings*), into a bug report. The app opens no remote debugging port and no inspector; the panel is only ever opened by the person at the computer.

A page whose process crashed, or that stops answering, no longer leaves a white window: a dialog names the reason (Chromium's `render-process-gone` reason and exit code) and offers **Neu laden** / **Reload** – or **Warten** / **Wait** while a page hangs. The reason is also written to the app's log (stderr).

## Files dropped on the app

PDFs, images (PNG, JPEG, GIF, WebP, AVIF, HEIC), Markdown and text files can be handed to the app ([`files.js`](files.js)): dropped on the Dock icon or opened with **Open With** on macOS (the app declares these types with the rank *Alternate* – it never becomes their default app), opened with the app on Windows (**Open with → Flowplan**, or dropped on the app's shortcut – no file types are associated, so no default changes) and Linux (the desktop file lists the types), passed on the command line, or dropped on the window where the page does not take them itself (Flowplan's editor and uploads keep their own drop zones). The app first checks each file – type by extension **and** content, at most 10 files, images and PDFs up to 50 MB, text up to 5 MB (the instance may allow less and says so) – then asks, naming the files, the profile and the instance:

| Choice | What happens |
| --- | --- |
| **In den Eingang** / **Into the Inbox** | One record per file in the inbox of the active profile: images and PDFs through `POST /api/upload` and `capture.record`, Markdown and text through the database's Markdown import (`POST /api/pages/<id>/import-markdown`). |
| **Als neue Seiten** / **As New Pages** | One page per file in the inbox's space (or the first space), through the instance's import (`POST /api/import/source` with a one-note Obsidian vault: Markdown becomes a real page, images and PDFs are embedded). |

Nothing is read before the person chose; afterwards the new record or page opens.

## Launch at login

**Beim Anmelden öffnen** / **Open at login** in the settings, off by default, and optionally **Ohne Fenster starten** / **Start without a window** ([`autostart.js`](autostart.js)): macOS and Windows through the system's login items (`app.setLoginItemSettings`), Linux through an XDG autostart entry `~/.config/autostart/flowplan.desktop` (or under `$XDG_CONFIG_HOME`) that starts the AppImage itself (not its temporary mount), or the command a package names in `FLOWPLAN_LAUNCH_COMMAND` (the [Nix package](#nix-and-nixos): `flowplan` from the `PATH`). Started without a window (on macOS the app itself opens none when the system opened it at login), macOS keeps the Dock and menu bar icon, Windows and Linux the tray icon – without the tray icon the window starts minimised. Switching it off removes the login item or the file.

## Printing and PDF

**Drucken …** / **Print…** (⌘P / Ctrl+P) shows the page as it will print in a preview window – Chromium's PDF viewer, whose print button opens the system's print dialog; **Als PDF sichern …** / **Save as PDF…** asks where with the system's save dialog ([`print.js`](print.js)). Both use the page's print stylesheet (Flowplan hides its sidebar and toolbars) and its `@page` size; otherwise A4, or Letter where the system's region uses it (US, Canada, Mexico, …), with default margins, backgrounds, a tagged PDF and an outline from the headings.

## Settings

**Einstellungen …** / **Settings…** (in the *Flowplan* menu on macOS, under *File* on Windows and Linux, and in the tray) opens [`pages/settings.html`](pages/settings.html): the tray or menu bar icon, launch at login and the hidden start, the quick capture shortcut (change by pressing a combination, default, off, try it), the quick actions, the offline queue (count, **Send now**, whether it is encrypted), the spell checker's languages, on a Mac with the helper [Apple Intelligence (optional)](#apple-intelligence-on-the-mac-optional) with its availability, the version and **Nach Updates suchen …**. Everything is saved at once in `config.json` (`settings`) and checked again when it is read ([`settings.js`](settings.js)) – unknown keys and wrong values fall back to the default.

## System audio for meeting notes

Meeting notes of the web app (`/meet`) record the microphone ("me") and, in the app, also what the computer plays – the other participants of a call in Zoom, Teams, Meet or the like – without a bot joining the call ([`system-audio.js`](system-audio.js)). The instance's bridge offers `FlowplanDesktop.systemAudio` (`{ supported, platform, needsPermission?, reason? }`) and `FlowplanDesktop.armSystemAudio()`: it arms the window's **next** `getDisplayMedia()` for about ten seconds, and the app answers that one request without a picker with a screen (the page stops the video at once) and the system's audio (`audio: "loopback"`). On Linux the system's audio is the monitor of the default output, recorded through PulseAudio (PipeWire's PulseAudio server is enough; offered when a PulseAudio socket exists, otherwise `reason: "no-sound-server"`); as the desktop's screen picker would open under Wayland, the requesting frame itself stands in as the video. Only the main frame of the profile's own instance can arm; every other `getDisplayMedia()` is refused as before.

- **Windows 10 and 11**: the audio of the default output device (WASAPI loopback). Nothing to allow.
- **macOS 13 or later**: the first recording asks for **Screen & System Audio Recording** (on macOS 14.2 and later also for recording the system audio). When it is missing, the page hears why and the app opens *System Settings → Privacy & Security → Screen & System Audio Recording*: switch on Flowplan, then restart Flowplan. Electron 45 uses Chromium's defaults here (a CoreAudio tap from macOS 14.2, ScreenCaptureKit on 13.0–14.1) – no feature switch. macOS 12 and older cannot record system audio.
- **Linux**: the monitor of the default output, through PulseAudio – PipeWire's PulseAudio server (`pipewire-pulse`, the default on current distributions) is enough. Nothing to allow and no picker, also under Wayland. Without a PulseAudio socket (`$PULSE_SERVER` or `$XDG_RUNTIME_DIR/pulse/native`, e.g. ALSA or JACK alone) it is not offered (`reason: "no-sound-server"`) and meeting notes record the microphone alone.

Use **headphones**: with speakers the microphone hears the others again, and the notes get their words twice.

## Apple Intelligence on the Mac (optional)

**Optional, and off with one switch.** Flowplan's AI features can use Apple's on-device model ([Foundation Models](https://developer.apple.com/documentation/foundationmodels)) on the Mac instead of a server. Nothing leaves the Mac: the prompt goes from the page to the app, from the app to a small helper on the same Mac, and the answer comes back the same way – no network, no account, no server of Flowplan or of anyone else.

| | |
| --- | --- |
| **Needs** | macOS 26 or newer, a Mac with Apple silicon, and **Apple Intelligence** switched on in System Settings → Apple Intelligence & Siri (the model downloads in the background the first time). The Mac's language must be one the model supports. Windows, Linux and Intel Macs never have it. |
| **Turn it off** | **Einstellungen → Apple Intelligence (optional) → Apple Intelligence auf diesem Mac nutzen** / **Settings → Apple Intelligence (optional) → Use Apple Intelligence on this Mac**. On by default where it is available. Off, the helper is stopped at once and never started again, and pages of the instance loaded afterwards have no `window.FlowplanDesktop.ai` (pages already open after reloading). The setting is saved in `config.json` (`settings.deviceAi`). The page also shows whether the model is available, and why not. |
| **Other switches** | The Flowplan server has its own: each person can turn AI features off in their settings, and an administrator for the whole instance. This switch in the app is an additional, local one – it decides for this Mac alone. |

How it works ([`device-ai.js`](device-ai.js), decisions in [`device-ai-rules.js`](device-ai-rules.js), the helper in [`native/device-ai`](native/device-ai)):

- **The bridge.** `window.FlowplanDesktop.ai` exists only on macOS builds that carry the helper, with the setting on, on the pages of the window profile's own instance – the same rules as the rest of `window.FlowplanDesktop`: every call is answered only for the main frame of that origin in that profile's session. It offers `version` (1), `availability()` (`{ available, reason?, languages? }`, with `reason` one of `unsupported-os`, `device-not-eligible`, `apple-intelligence-off`, `model-not-ready`, `unsupported-language`, `error`), `generate({ id, instructions?, prompt, schema?, temperature?, maxTokens? })` (`{ text }`, or `{ json }` with a schema), `stream(request, onChunk)` (`onChunk` gets the text so far; the result is `{ text }`) and `cancel(id)`. Errors are `Error`s with a `code`: `unavailable`, `context-too-long`, `guardrail`, `cancelled`, `busy` or `error`.
- **Checked twice.** The app checks every request again before the helper sees it: an id of letters and digits, a prompt of at most 24,000 characters and instructions of at most 8,000 (longer ones are `context-too-long`), a temperature between 0 and 2, at most 4,096 tokens, and a schema of the subset the model takes – `object` (at most 50 properties), `array` (with `minItems`/`maxItems`), `string`, `number`, `integer`, `boolean` and string `enum`s, at most six levels and 200 nodes; other keywords are dropped, other types refused. Answers are checked too (known codes and reasons only, size limits).
- **The helper.** A command-line tool in Swift that talks JSON lines over stdin and stdout. The app starts it on the first request – never at launch, never with the setting off – one request at a time (another one is `busy`; `availability` is always answered), and stops it after five minutes without requests, when the setting goes off and when the app quits. A request ends after two minutes (the helper is then stopped, a new one starts on the next request); a crashed helper is started again on the next request after a short pause (0.5 s, doubling up to 30 s), and after more than five crashes in ten minutes the model counts as unavailable until they are over. A page that goes away or loads another document cancels its request. The helper is only ever stopped by its own process id. It has no network code at all.
- **Built and signed.** The [release workflow](.github/workflows/release.yml) builds the helper on the macOS runner as a universal binary (`swift build -c release --arch arm64 --arch x86_64` in `native/device-ai`, with Xcode 26 for the macOS 26 SDK; the Intel slice answers `device-not-eligible`, and an older SDK builds a helper that answers `unsupported-os`). electron-builder puts it next to the app's executable as `Flowplan.app/Contents/MacOS/device-ai` (`build.mac.extraFiles`) and signs it with the app – the same Developer ID, the hardened runtime and a secure timestamp – before notarizing; a step after the build checks exactly that with `codesign`. Builds without the helper (Windows, Linux, `npm start` without a built helper) simply have no `ai`.

For development on a Mac, `swift build -c release` in `native/device-ai` makes the helper that `npm start` uses (`native/device-ai/.build/release/device-ai`). `FLOWPLAN_DEVICE_AI_HELPER=<path>` points the unpackaged app to another helper – the tests use the stand-in [`test/fake-device-ai.mjs`](test/fake-device-ai.mjs) – and `FLOWPLAN_DEVICE_AI_HELPER=off` hides it; the packaged app ignores the variable.

## Signing in with passkeys and SSO

**On Windows, passkeys sign in right in the app window.** Chromium hands WebAuthn to Windows' own API there, so **Mit Passkey anmelden** / **Sign in with a passkey** opens the native Windows Hello prompt (face, fingerprint, PIN, a security key or a phone) over the app – for the instance's own origin, as in a browser. The app says so to the instance's pages (`window.FlowplanDesktop.passkeys = "window"`, [`preload.js`](preload.js)); if Chromium itself asks which of several passkeys to use, the app shows a small dialog. Is the prompt cancelled or does it fail, the sign-in page offers **Im Browser anmelden** / **Sign in in the browser** – the browser hand-off below. Adding a passkey in the settings also works in the window. This needs a Flowplan server newer than 0.8.13; older servers keep handing passkeys to the browser. `FLOWPLAN_PASSKEYS=window` or `browser` picks the way on any system (used by [`test/passkeys.mjs`](test/passkeys.mjs)).

**On a Mac, signing in with a passkey uses the Keychain through the browser.** **Mit Passkey anmelden** / **Sign in with a passkey** opens the default browser (the hand-off below) – that is where the passkeys of your iCloud Keychain and password managers are, the same ones Safari, Chrome and the iPhone use; the button says so (**öffnet deinen Browser – für Passkeys aus dem Schlüsselbund** / **opens your browser – for passkeys from the Keychain**). A release built with a provisioning profile can also keep passkeys of its own in the window with Touch ID – see [Passkeys with Touch ID on macOS](#passkeys-with-touch-id-on-macos); the sign-in page then offers them as a second way, **Mit Touch ID dieser App** / **With this app's Touch ID**, and if the window's passkey is not known to the instance (**Dieser Passkey ist hier nicht bekannt.**), the error links to the browser right away (**Passkey aus dem Schlüsselbund? Im Browser anmelden**). The page tells the Mac by `window.FlowplanDesktop.os` (`"darwin"`, `"win32"` or `"linux"`, [`preload.js`](preload.js)) and, for older apps without it, by the user agent. This needs a Flowplan server newer than 0.10.1.

On macOS and Linux, passkeys (iCloud Keychain, password managers) and – on every system – identity providers that ask for one only work in a real browser. In the app, **Mit Passkey anmelden** and **Mit SSO anmelden** therefore open the sign-in in the default browser:

1. The app creates a random secret and opens the instance with its hash (`/api/auth/desktop`). A small window **Weiter im Browser** / **Continue in the browser** waits in the app.
2. You sign in in the browser as usual and confirm **In der App anmelden** / **Sign in to the app**.
3. The browser opens `flowplan://sign-in` with a one-time code; the app redeems it with its secret and is signed in.

If the browser cannot hand the link to the app, copy the link behind **Flowplan-App öffnen** / **Open the Flowplan app** on the browser's last page (right-click → Copy link address) and paste it into the waiting window (**Code einfügen** / **Paste code**); the bare code from that link works too. This is needed on **Linux** when `flowplan://` is not registered: the AppImage and the `.tar.gz` do not install a `.desktop` file by themselves. To register the link type once, integrate the AppImage (AppImageLauncher, `appimaged`, or Gear Lever), or install the desktop file by hand – it is inside the AppImage as `flowplan.desktop` with `MimeType=x-scheme-handler/flowplan` – and run

```sh
xdg-mime default flowplan.desktop x-scheme-handler/flowplan
```

macOS and Windows register the link type when the app is installed.

The code is valid for one minute, works once and only together with the secret that never leaves the app – a link caught elsewhere is useless, and the app ignores codes for sign-ins it did not start or for another instance. E-mail and password sign in directly in the app. This needs a Flowplan server newer than 0.3.2.

### Adding a passkey to the iCloud Keychain (macOS)

On a Mac, **Einstellungen → Konto → Passkeys → Passkey hinzufügen** offers **Im Schlüsselbund (iCloud)** / **In the Keychain (iCloud)** – the default – and, where [Touch ID](#passkeys-with-touch-id-on-macos) runs in the window, **Nur in dieser App (Touch ID)** / **Only in this app (Touch ID)**. A passkey in the Keychain works in Safari, on the iPhone and on other Macs too; one made with Touch ID in the app stays in this app on this Mac.

1. The page asks its instance for a one-time link (`POST /api/auth/passkey-app-link`, Flowplan's `lib/app-passkey.ts`): valid five minutes, once, only for registering one passkey of the signed-in account – no session.
2. It calls `window.FlowplanDesktop.addPasskeyInBrowser(url)` ([`preload.js`](preload.js)). The app ([`main.js`](main.js), [`guards.js`](guards.js) `passkeyLinkUrl`) opens it in the default browser only if it is `/passkey-add?token=…` of the calling window's own instance (https, or http on loopback like the instance itself) and nothing else, at most once every two seconds; otherwise it answers `false`. If the browser does not open, a dialog says so.
3. The browser creates the passkey ("Passkey · Mac") and says to close the window – there is no way back into the app, and none is needed.
4. The app's window asks the instance every two seconds whether the link was used and lists the passkeys (`POST /api/auth/passkey-app-status`, for its own account only) until the new passkey is there, the link is gone, or **Abbrechen** / **Cancel**.

The bridge method exists on macOS only (`FLOWPLAN_PASSKEY_LINK=1` or `0` decides on any system, used by [`test/passkeys.mjs`](test/passkeys.mjs)); without it – Windows, Linux, older apps – the settings keep their way. This needs a Flowplan server newer than 0.10.1 and a desktop app newer than 1.3.11.

### Passkeys with Touch ID on macOS

Prepared, and **off until the maintainer adds a provisioning profile** (#356). Electron 45 has a platform authenticator of its own on the Mac (`app.configureWebAuthn({ touchID })`): passkeys created in the app window live in the Mac's keychain, bound to its Secure Enclave, and are unlocked with Touch ID – the window can then sign in with those passkeys (`window.FlowplanDesktop.passkeys = "window"`). Unlike on Windows this is the **second** way on the sign-in page: **Mit Passkey anmelden** stays the browser hand-off (the iCloud Keychain, which this authenticator never sees – macOS still names the app in its prompt, “Flowplan” wants to use your passkey for *host*, but offers only the app's own passkeys), and **Mit Touch ID dieser App** / **With this app's Touch ID** below it uses the window's passkey; an unknown passkey links to **Im Browser anmelden** in the error.

What these passkeys are:

- **Device-bound and app-only.** A passkey added in the app exists on this Mac, in this app – not in iCloud Keychain, not in Safari or another browser, not on the iPhone, and not on another Mac. Passkeys saved in iCloud Keychain or a password manager stay unreachable for the app (that would need Apple's associated domains, which cannot list every self-hosted instance); they keep working through **Im Browser anmelden**.
- **One per profile.** Electron keeps them per session, so each profile (instance) has its own.
- **Touch ID / Secure Enclave needed**: Apple silicon, or an Intel Mac with a T2 chip. Without one, `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()` is `false` in the window and the sign-in falls back to the browser.
- Removing the app does not remove them from the keychain; removing them in the instance's settings makes them useless.

How it switches on – nothing changes before all of this holds:

1. The release workflow finds the secret `MAC_PROVISIONING_PROFILE` (and the build is signed: `CSC_LINK`, `APPLE_TEAM_ID`). Without it the step **Touch ID for passkeys** ends at once: the app is signed with `build/entitlements.mac.plist` alone, no profile is embedded, `build/update.json` is the same as before.
2. With it, [`scripts/touchid.mjs`](scripts/touchid.mjs) checks the profile (Developer ID, not expired, App ID `<TEAM_ID>.app.flowplan.desktop`, the team, `keychain-access-groups` covering `<TEAM_ID>.app.flowplan.desktop.webauthn`) and stops the build if it does not fit – an app whose entitlements its profile does not cover does not launch. It writes the main app's entitlements (`build/entitlements.mac.plist` plus `keychain-access-groups`, `com.apple.application-identifier`, `com.apple.developer.team-identifier`; the helpers keep `entitlementsInherit`) and names the keychain group in `build/update.json` (`"touchID"`). electron-builder embeds the profile (`-c.mac.provisioningProfile`, `-c.mac.entitlements`); a check after the build looks for the profile, the group in the app's entitlements and none in the helpers.
3. The app (`sign-in.js`) calls `app.configureWebAuthn` once it is ready – only on macOS, only when `build/update.json` names the group, inside `try`/`catch` – with a prompt in the app's language (“Flowplan” is trying to use your passkey for example.org). Only when that call succeeds do passkeys stay in the window; `FLOWPLAN_PASSKEYS=browser` still sends them to the browser. Unsigned builds and `npm start` never have the key.

**Steps for the maintainer** (Apple Developer account of team `V7N2K54KJN`, the one that signs the releases):

1. [developer.apple.com](https://developer.apple.com/account/resources/identifiers/list) → Certificates, Identifiers & Profiles → **Identifiers**: make sure the App ID `app.flowplan.desktop` exists (or create it: App IDs → App, Bundle ID *Explicit* `app.flowplan.desktop`). No capability needs to be ticked: every provisioning profile already carries the keychain group `<TEAM>.*`, which Touch ID uses ("Keychain Sharing" is an Xcode term, not a switch in the portal).
2. **Profiles → +** → under *Distribution* **Developer ID** → App ID `app.flowplan.desktop` → the **Developer ID Application** certificate that `CSC_LINK` holds → name it (e.g. *Flowplan Desktop Developer ID*) → **Generate** and download the `.provisionprofile`.
3. Check it on a Mac: `security cms -D -i Flowplan_Desktop_Developer_ID.provisionprofile | plutil -extract Entitlements xml1 -o - -` should list `com.apple.application-identifier` = `V7N2K54KJN.app.flowplan.desktop` and `keychain-access-groups` with `V7N2K54KJN.*`.
4. `base64 -i Flowplan_Desktop_Developer_ID.provisionprofile | pbcopy` → repository secret **`MAC_PROVISIONING_PROFILE`** (Settings → Secrets and variables → Actions). `APPLE_TEAM_ID` must be `V7N2K54KJN`.
5. Run **Actions → Release**. The step *Touch ID for passkeys* prints the profile's name and expiry and the keychain group; the check after the build prints *Touch ID: profile embedded*.
6. The profile expires with the Developer ID certificate: renew both together (new profile → new secret). Removing the secret switches Touch ID off again with the next release (passkeys created in the app then stop working there; the browser sign-in remains).

**Device test** (a Mac with Touch ID, the release built with the profile, an instance newer than 0.8.13):

- [ ] The app launches from the DMG and after an update from the previous version (no “cannot be opened” – that would be a profile/entitlement mismatch); `spctl -a -vv /Applications/Flowplan.app` says `accepted, source=Notarized Developer ID`.
- [ ] `codesign -d --entitlements - /Applications/Flowplan.app` lists `keychain-access-groups` `V7N2K54KJN.app.flowplan.desktop.webauthn`; `Contents/embedded.provisionprofile` exists.
- [ ] The sign-in page shows **Mit Passkey anmelden** (opens the browser, “für Passkeys aus dem Schlüsselbund”) and below it **Mit Touch ID dieser App** (`window.FlowplanDesktop.passkeys` is `"window"`, `window.FlowplanDesktop.os` is `"darwin"` in the developer tools).
- [ ] **Mit Passkey anmelden** → the browser → an iCloud Keychain passkey → signed in to the app.
- [ ] Settings → add a passkey: the Touch ID prompt says “Flowplan” is trying to use your passkey for *host* (German system: … deinen Passkey für *host* zu verwenden); the passkey appears in the instance's list.
- [ ] Sign out, **Mit Touch ID dieser App** → Touch ID → signed in; nothing opened in the browser.
- [ ] Cancel the Touch ID prompt → error; **Mit Passkey anmelden** (the browser) is still there.
- [ ] A Touch ID passkey whose entry was removed in the instance → **Dieser Passkey ist hier nicht bekannt.** with **Passkey aus dem Schlüsselbund? Im Browser anmelden**, which opens the browser hand-off and signs in.
- [ ] Two accounts with passkeys on the same instance: the app asks which one (dialog).
- [ ] A second profile (another instance) does not see the first profile's passkeys.
- [ ] Quit and relaunch: the passkey still works. Sign in with e-mail and password and with SSO still works.
- [ ] A Mac without Touch ID (Intel without T2, or Touch ID off in a VM): the sign-in falls back to the browser.
- [ ] A release without the secret: the app behaves as before (passkeys in the browser).

### How long the app stays signed in

The instance gives the app its long sign-in (by default 90 days without use) only when the app proves the sign-in its own – the `FlowplanDesktop/` user agent alone, which any browser can send, does not count (Flowplan's `lib/app-devices.ts`). The browser hand-off above is that proof. For e-mail and password, the app creates a random **device key** per profile (an id and a 32-byte secret, [`device-key.js`](device-key.js)), keeps it in the user data folder (`device-keys/<profile>.json`, encrypted with `safeStorage` like quick capture's queue; mode 0600 without a key store) and hands it only to the main frame of that profile's instance (`window.FlowplanDesktop.deviceKey`). The sign-in form sends it with the password; the instance registers it at the first sign-in of the account on this computer and wants the same key afterwards. Removing the profile removes the key. Version 1.3.0 and older have none: their password sign-ins last like a browser's.

## Updates

The app checks the latest release of this repository 15 seconds after starting, every six hours and via **Nach Updates suchen …** in the menu ([`updates.js`](updates.js), [electron-updater](https://www.electron.build/auto-update)). Nothing pops up in the middle of work: no dialog, no window that takes the focus. A small toast in the bottom corner of the window ([`pages/update.html`](pages/update.html), a view inside the window that never takes the focus by itself) shows the download with percent, size and speed (**Ausblenden** hides it), the progress also shows on the Dock icon or taskbar button, and typing goes on undisturbed.

| Installed as | What happens |
| --- | --- |
| Windows installer | Downloads in the background with its progress; once ready the toast, the app menu and the tray offer **Neu starten** / **Neu starten und auf … aktualisieren**; otherwise it installs when the app quits – into the folder it was installed in (the setup reads it from the registry and skips its pages). |
| Linux AppImage | The same – the AppImage replaces itself. |
| macOS, signed | The same. |
| [Nix / NixOS](#nix-and-nixos), or any package that sets `FLOWPLAN_UPDATES_MANAGED_BY` | No update of its own, no check: **Nach Updates suchen …** says that updates come through the package manager it names. |
| Windows ZIP (no `Uninstall Flowplan.exe` next to `Flowplan.exe`) | The toast names the new version with **Herunterladen** / **Download** – the new `.zip` for the same architecture from the release (the download page with an `FLOWPLAN_UPDATE_URL` mirror) – and **Was ist neu?**; quit Flowplan and replace the folder's contents with the new ZIP's. Once per version, again only when asked (**Nach Updates suchen …** says the same). It never downloads or runs the setup, which would install a second copy in the default folder and leave this one old (#6). No in-place swap after quitting either: replacing a running app's folder from a helper (locked files, a half-copied folder on a USB stick, no way back) is more risk than the one click it saves. |
| macOS unsigned, Linux `.tar.gz` | The toast names the new version with **Zur Download-Seite** ([flowplan.org/download](https://flowplan.org/download)) – once per version, again only when asked. macOS only lets signed apps replace themselves. |

A check from the menu answers in the same toast (up to date, or what failed); automatic checks stay quiet when nothing is new or the connection is missing, a failed download is said in the toast. Updates are found through the files `latest-mac.yml`, `latest.yml` (Windows) and `latest-linux*.yml` that every release carries, next to `.blockmap` files for smaller downloads. `FLOWPLAN_UPDATE_URL` points the app to another source – a folder with the same files, for example a mirror inside a company network. It must start with `https://` (`http://` only for `localhost`, used by `test:update`); anything else is ignored, and the toast always names the source it used.

### Trust model of unsigned builds

Until the certificates below exist, a downloaded update is verified only by the SHA-512 in the release feed (`latest*.yml`), fetched over HTTPS from GitHub Releases (or the `https://` mirror in `FLOWPLAN_UPDATE_URL`). There is no code signature to check, so whoever can publish a release of this repository – or whoever controls the mirror – can ship any code to every installed app. Treat the release workflow and the repository's write access accordingly. With `WIN_CSC_LINK` set, electron-updater additionally checks the Windows update's signature against the publisher; with `CSC_LINK`, macOS only installs updates signed by the same team.

## Signing

Releases are unsigned until the repository has these secrets (Settings → Secrets and variables → Actions):

| Secret | For |
| --- | --- |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | macOS: Developer ID Application certificate (`.p12`, base64 or a URL) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | macOS notarization |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows code signing certificate |
| `MAC_PROVISIONING_PROFILE` | optional: macOS Developer ID provisioning profile for `app.flowplan.desktop` (base64) – [Touch ID for passkeys](#passkeys-with-touch-id-on-macos) |

With `CSC_LINK` set, the release workflow marks the macOS app as signed (`build/update.json`) and it updates itself like on Windows. The workflow imports the certificate into a keychain of its own and passes it to electron-builder by name (`CSC_KEYCHAIN`, `CSC_NAME`); the official macOS releases are signed and notarized from 1.0.6 on.

### macOS: no more quarantine warning

Browsers mark every download with `com.apple.quarantine`; Gatekeeper then opens the app without asking only if it is signed with a **Developer ID** and **notarized** by Apple. electron-builder does both (and staples the ticket) as soon as the secrets above are set:

1. Join the [Apple Developer Program](https://developer.apple.com/programs/) (99 USD a year, as a person or an organisation).
2. On a Mac: Xcode → Settings → Accounts → Manage Certificates → **+** → **Developer ID Application** (or create it under Certificates on developer.apple.com).
3. In Keychain Access, export that certificate together with its private key as `.p12` with a password. `base64 -i developer-id.p12 | pbcopy` → secret `CSC_LINK`; the password → `CSC_KEY_PASSWORD`.
4. On [account.apple.com](https://account.apple.com) → Sign-In and Security → **App-Specific Passwords**, create one → `APPLE_APP_SPECIFIC_PASSWORD`; your Apple ID e-mail → `APPLE_ID`; the Team ID (Membership details on developer.apple.com) → `APPLE_TEAM_ID`.
5. Run **Actions → Release**. Check a download with `spctl -a -vv /Applications/Flowplan.app` – it should say `accepted, source=Notarized Developer ID`.

Windows has the same with SmartScreen: a code signing certificate (`WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`) removes the warning once the certificate has gathered reputation with Microsoft.

## Releasing

**Actions → Release → Run workflow** (patch, minor or major):

1. raises the version in `package.json`, commits it on `main` and tags `v1.2.3`,
2. creates the release as a draft,
3. builds macOS (with the [Apple Intelligence helper](#apple-intelligence-on-the-mac-optional), signed with the app), Windows and Linux on GitHub's runners and attaches the apps and the update files,
4. publishes the release once every system is attached,
5. points the [Nix flake](#nix-and-nixos) at it ([`nix.yml`](.github/workflows/nix.yml)): [`scripts/update-nix.mjs`](scripts/update-nix.mjs) writes the version and the SRI hashes of the AppImages – checked against the SHA-512 in `latest-linux*.yml` – into `nix/release.json` and commits it to `main` as `github-actions[bot]`. A release without an AppImage changes nothing; a failure here leaves the published release as it is.

The Nix step also runs when a release is published by hand, and from **Actions → Nix → Run workflow** (a version, or empty for the latest release). Locally: `node scripts/update-nix.mjs [1.2.3]` (with `nix store prefetch-file` when Nix is installed, otherwise Node downloads and hashes the AppImage), then `nix build` and `nix flake check`.

If a build fails, run the workflow again with **rebuild** set to the version (e.g. `1.0.1`): it builds that version again and completes its draft release instead of raising the version.

Installed apps find the new version within six hours; the download page offers it right away. CI (`ci.yml`) checks every push with a syntax check, the tests without a network (`test:security`, `test:features`, and `test:offline`, `test:profiles`, `test:notifications` and `test:app` under `xvfb-run` where it is installed), that the installed Electron is one of the three majors Electron still patches (anything older than `latest − 2` fails) and a Linux test build. CI and the release workflow run on GitHub's runners; the release workflow is dispatched by maintainers only.

## Development

Node.js 22 or newer.

```sh
npm ci
npm start                  # the app against any instance
npm run check              # syntax check
npm test                   # security guards and features (Node only), offline use, profiles, notifications, Handoff, the desktop features and Apple Intelligence (Linux without a display: xvfb-run -a npm test)
npm run test:security      # guards alone: bridges, navigation, profiles, notifications, permissions, update source, health check, languages, links, files, settings
npm run test:certificates  # self-signed certificates: the pin, the verify proc's decision, every request through Chromium (Node only)
npm run test:certificates-app # self-signed certificates in the running app against an HTTPS stand-in (Electron; xvfb-run on Linux)
npm run test:features      # the decisions behind the new features, and what the app asks an instance, against a stand-in (Node only)
npm run test:profiles      # profiles in the running app (Electron; xvfb-run on Linux without a display)
npm run test:notifications # notifications in the running app against a stand-in instance (Electron; xvfb-run on Linux)
npm run test:app           # right-click menu, quick capture (targets, chips, queue, undo, region, voice, quick actions, setup step, hint), tray, links, page windows, files, settings, PDF and the update toast in the running app (Electron; xvfb-run on Linux)
npm run test:device-ai     # Apple Intelligence: requests checked, the helper process against a stand-in (Node only)
npm run test:device-ai-app # Apple Intelligence: window.FlowplanDesktop.ai in the running app with the stand-in helper, and the setting (Electron; xvfb-run on Linux)
npm run dist:mac           # DMG and ZIP (universal), only on macOS
npm run dist:win           # installer and ZIP (x64 and ARM)
npm run dist:linux         # AppImage and tar.gz (x64 and ARM)
```

The results are in `dist/`. Tests against a packaged app:

```sh
npx electron-builder --mac zip --arm64 --publish never
FLOWPLAN_APP="$PWD/dist/mac-arm64/Flowplan.app/Contents/MacOS/Flowplan" npm run test:smoke -- https://your-instance.example
FLOWPLAN_APP="$PWD/dist/mac-arm64/Flowplan.app/Contents/MacOS/Flowplan" npm run test:update
FLOWPLAN_APP="$PWD/dist/mac-arm64/Flowplan.app/Contents/MacOS/Flowplan" npm run test:offline
```

`test:security` ([`test/security.mjs`](test/security.mjs), Node alone, no network) checks the guards: the bridge is absent on anything but the app's own pages, the instance's tiny bridge exists only on its own origin and offers nothing but notifications, notifications ask only the profile's own instance with its session and a click opens nothing else, `https://evil.example/api/auth/x` opens in the browser while `<server>/api/auth/x` stays in the window, another profile's instance stays out of the window, every profile has its own session and `config.json` cannot pick one, only the microphone alone is granted, persistent storage only to the profile's own instance (request and check), `http://` update sources are refused, the health check's verdicts, which system languages pick which words and that the catalogues in `locales/` fit together (see below). `test:smoke` checks setup, loading, the offline page, a suggested address, that other servers are refused and the sign-in through the browser (the latter with the development sign-in of a local instance); `test:update` offers the app a newer version from a local source and checks that it is found and offered; `test:offline` (with `test:security` also `npm test`, no instance needed) checks that the window offers what offline use needs (persistent storage included), that the instance has no bridge, and that without a connection the copy stored by the service worker opens – also after a failed page of the instance – and the offline page only without a copy. `test:profiles` checks with two stand-in instances that an old single address becomes the first profile, that new profiles – also a second one on the same instance – see none of the other profiles' cookies, switching from the menu, that another profile's address goes to the browser, renaming and removing (its session is emptied) and `--profile=<id>`, that a switch keeps the window's size and place and shows the cover in between, and that a window saved where no screen is opens centred. `test:notifications` checks settings, Do Not Disturb, backoff and which notifications are new with Node alone, then with stand-in instances that old notifications are not shown, a new one is (the app reports it through an app event, as Linux CI has no notification server) with the badge on the unread count, that a click opens its page on the instance only – and switches to another profile –, Do Not Disturb, the switch from the menu and from the web app's bridge, **All Profiles** and that a restart shows nothing twice.

`test:features` ([`test/features.mjs`](test/features.mjs), Node alone) checks the settings (defaults per system, only valid shortcuts and languages), the right-click menu's items (suggestions first, only `http(s)`/`mailto` links to the system, the last spell checker language stays), `flowplan://` links (forms, refused origins and paths, which profile), files (type by extension and content, sizes, command line arguments, the vault and its ZIP), remembered page windows, launch at login (login item options, the XDG entry and its quoting), PDF options, the update toast (what shows when – never for a quiet automatic check; a Windows ZIP copy, told apart by the missing uninstaller, is offered the new ZIP instead of the setup) and the tray's menu, quick capture's pure rules (targets and their order, what the window may send, the encrypted queue store, backoff, a lost answer retried with the same key and body, "Recently captured" and the ten-second undo, quick actions, the setup step's defaults and the one-time hint, screen region rectangles, the capture window's microphone-only permission, the tray's queue entries), and runs quick capture (targets, preview, saving as JSON and multipart with its Idempotency-Key, undo, link preview, transcription, AI suggestion, an older instance), today's tasks, upload and both imports against the stand-in instance of [`test/stand-in.mjs`](test/stand-in.mjs) (the instance's origin on every change, a multipart body with its length, refused redirects, offline). `test:app` runs the same stand-in against the app: no native menu where the page shows its own, the menu for fields, links and images, **Add to Dictionary** in the profile's session, the bridge (spelling, windows only for its own pages, a synthetic drop does nothing), back and forward (the menu items follow what the page reports; menu, swipe and mouse buttons send their command), Shift-click and `openWindow` into windows that come back after a restart, quick capture with the profile's cookie and an Idempotency-Key (the one-time hint and that it stays away, chips and removing one, the target picker with Tab, undo and open, Recently captured, the clipboard with a link preview, attachments with refused files, a screen region on the overlay, a voice note with Chromium's fake microphone and the instance's transcript, the AI suggestion as chips, Shift+Enter, Esc, as a task, signed out; offline the capture is queued – window and tray show it – and sent on resume, an answer lost on the way retried with the same key and body and saved once), quick actions in the settings (registered, preset window, a taken shortcut reported), the first-run setup step (defaults, a taken shortcut, try it, the switches are the settings, no hint afterwards), the tray's tasks, `flowplan://open` (an unknown instance is asked about and nothing opens), files (checked, nothing sent before the choice, into the inbox and as pages), the settings (the XDG autostart entry, a taken shortcut is refused and the old one stays), **Save as PDF**, the print preview and the update toast instead of a dialog. System audio for meeting notes is checked in all three: `test:security` (only the main frame of the own instance arms, the screen only for an armed window, both bridge variants, the Info.plist texts in seven languages), `test:features` (what each system offers – Windows 10+, macOS 13+, Linux with a PulseAudio server –, arming once for ten seconds, the answer) and `test:app` (an unarmed `getDisplayMedia()` is refused as before, an armed one is answered once with `audio: "loopback"` and the next refused, a frame inside the page cannot use the arming); whether real system audio is heard needs a Mac, a Windows PC or a Linux desktop with PulseAudio or PipeWire. `test:update` (packaged app) also pretends to be an AppImage on Linux: the download reports its progress in the toast and on the taskbar, and a download that does not match its checksum ends in the toast, never in a dialog. Spelling suggestions need Chromium's dictionaries, which it downloads on first use (CI cannot): the tests hand the app the parameters Chromium reports for a misspelled word.

`test:device-ai` ([`test/device-ai.mjs`](test/device-ai.mjs), Node alone) checks which helper runs where (the packaged Mac app only its own), every limit of a request and the schema subset (types, depth, size), what the helper may answer, and runs the process manager against the stand-in helper: started on the first request only, text, JSON and streams, `busy`, a cancel only from the page that asked (and a helper that ignores it is stopped), a crash and the restart after a pause, a timeout, stopped when idle and when switched off, and unavailable after crashing again and again. `test:device-ai-app` ([`test/device-ai-app.mjs`](test/device-ai-app.mjs)) checks in the running app that `window.FlowplanDesktop.ai` exists and is frozen on the instance with the stand-in helper, that nothing starts before the first call, the answers, the stream, errors with their code, `busy` and cancel, that another origin in the profile's session gets no `ai` even with a fooled preload, the settings (on by default, the availability line, off stops the helper at once and the bridge is gone after reloading) and that without a helper there is no `ai` and no section in the settings.

The app's own words live in [`locales/`](locales): one flat JSON catalogue per language (`de.json`, `en.json`, `fr.json`, `pl.json`, `pt.json` – European Portuguese –, `ru.json`, `zh.json`) with the dotted keys as names, for example `"menu.checkUpdates": "Check for Updates…"`. German is written first, English is the source other languages are translated from, French addresses the reader as "vous", Russian as "вы", Portuguese with "o seu/a sua" (never "tu"), Polish with the informal "ty" (as the web app's catalogues do), and [`locales/context.json`](locales/context.json) says for every key where the text appears. [`strings.js`](strings.js) reads the catalogues and picks the language by `app.getLocale()` (English for other languages): `zh`, `zh-CN`, `zh-Hans` and `zh-SG` get Simplified Chinese, while `zh-TW`, `zh-HK`, `zh-MO` and `zh-Hant` get English rather than characters their readers do not use (the Chinese terms follow the web app's `locales/zh.json`); `pt`, `pt-PT` and `pt-BR` get European Portuguese (`pt-PT` for `<html lang>` and formats), `pl` Polish and `ru` Russian, with the terms of the web app's `pl.json`, `pt.json` and `ru.json`. Quick capture's shorthand is read the English way in these languages, as in Chinese. A text missing or empty in a language other than German and English falls back to English. The pages in `pages/` get the language in their address and fill `data-i18n` attributes; as they run sandboxed and cannot read files, the preload asks the main process for the catalogues once before the page runs (`window.flowplanDesktop.strings`). A new text goes into `de.json` and `en.json` with the same key at the same place (and into the other catalogues where you can), and into `context.json`.

Translations are done on [translate.flowplan.org](https://translate.flowplan.org), which reads the catalogues from this repository and opens pull requests with the changes. `test:security` checks the catalogues: the same keys in the same order in German and English, no empty German or English text, no keys in French or Chinese that English does not have, the same `{0}` placeholders as English in every language, Chinese text in Han script, and that every `data-i18n` key of the pages exists.

Why Electron and not Tauri: Electron ships the same Chromium everywhere, the browser Flowplan is developed and tested in (service worker, IndexedDB, editor). Tauri uses the system's web views (WebKit on macOS, WebView2 on Windows) and needs a Rust toolchain; the app would be much smaller (~10 MB instead of ~110 MB).

## Contributing

This repository has issues and pull requests from forks turned off. Bug reports, ideas and code suggestions for the desktop app go to [Flowplan's issues](https://github.com/yannicschuller/flowplan/issues) – for code, link a branch of your fork there and it is reviewed and taken over from it.

## License

[GNU Affero General Public License v3.0](LICENSE), like Flowplan.
