# Flowplan Desktop for Nix and NixOS (flowplan#783): the AppImage of the
# GitHub release named in release.json, run in an FHS environment by
# appimageTools – nothing is built from source. scripts/update-nix.mjs (run
# by .github/workflows/nix.yml after every release) sets version and hashes.
#
# The store is read-only, so the app must not replace itself:
# FLOWPLAN_UPDATES_MANAGED_BY switches the built-in updater off (updates.js)
# and "Check for Updates…" says that Nix updates this installation.
{
  lib,
  stdenv,
  appimageTools,
  fetchurl,
  imagemagick,
}:

let
  release = lib.importJSON ./release.json;
  system = stdenv.hostPlatform.system;
  asset =
    release.assets.${system}
      or (throw "flowplan-desktop: the release ${release.version} has no AppImage for ${system}");

  pname = "flowplan-desktop";
  inherit (release) version;
  src = fetchurl { inherit (asset) url hash; };
  # The AppImage's own desktop file and icons (electron-builder writes them
  # from package.json: flowplan.desktop with the flowplan:// scheme).
  contents = appimageTools.extract { inherit pname version src; };
in
appimageTools.wrapType2 {
  inherit pname version src;
  # The same command as the AppImage's (package.json build.linux.executableName).
  executableName = "flowplan";

  extraBwrapArgs = [
    # Nix updates the app (updates.js): no self-update into the read-only store.
    "--setenv FLOWPLAN_UPDATES_MANAGED_BY Nix"
    # Launch at login starts the wrapper from the PATH (autostart.js), not
    # the store path behind it, which changes with every update.
    "--setenv FLOWPLAN_LAUNCH_COMMAND flowplan"
  ];

  extraInstallCommands = ''
    desktop=$out/share/applications/flowplan.desktop
    install -Dm444 ${contents}/flowplan.desktop "$desktop"
    # AppRun only exists inside the AppImage: start the wrapper instead,
    # with the arguments (a flowplan:// link, files) passed on.
    sed -i -E 's|^Exec=.*$|Exec=flowplan %U|' "$desktop"
    # flowplan:// links (sign-in hand-off, links to pages) open the app.
    if ! grep -q '^MimeType=.*x-scheme-handler/flowplan;' "$desktop"; then
      if grep -q '^MimeType=' "$desktop"; then
        sed -i -E 's|^MimeType=(.*)$|MimeType=\1;x-scheme-handler/flowplan;|; s|;;|;|g' "$desktop"
      else
        echo 'MimeType=x-scheme-handler/flowplan;' >> "$desktop"
      fi
    fi
    grep -q '^Exec=flowplan %U$' "$desktop"
    grep -q '^MimeType=.*x-scheme-handler/flowplan;' "$desktop"

    # The AppImage only has a 1024 px icon, a size the hicolor theme does
    # not list: the usual sizes next to it, so menus and docks find one.
    icon=${contents}/usr/share/icons/hicolor/1024x1024/apps/flowplan.png
    install -Dm444 "$icon" $out/share/icons/hicolor/1024x1024/apps/flowplan.png
    for size in 16 24 32 48 64 128 256 512; do
      mkdir -p $out/share/icons/hicolor/''${size}x''${size}/apps
      ${lib.getExe' imagemagick "magick"} "$icon" -resize ''${size}x''${size} \
        $out/share/icons/hicolor/''${size}x''${size}/apps/flowplan.png
    done
  '';

  meta = {
    description = "Flowplan as a desktop app: documents, databases, whiteboards and a journal";
    longDescription = ''
      A window around a Flowplan instance with native menus, quick capture,
      notifications, flowplan:// links and offline use. All data stays on the
      server. Packaged from the AppImage of the GitHub release.
    '';
    homepage = "https://github.com/yannicschuller/flowplan-desktop";
    changelog = "https://github.com/yannicschuller/flowplan-desktop/releases/tag/v${version}";
    license = lib.licenses.agpl3Only;
    platforms = builtins.attrNames release.assets;
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    mainProgram = "flowplan";
  };
}
