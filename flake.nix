{
  # Flowplan Desktop for Nix and NixOS (flowplan#783): the AppImage of the
  # current GitHub release, wrapped for NixOS (nix/package.nix). Version and
  # hashes live in nix/release.json and follow every release.
  description = "Flowplan as a desktop app (the AppImage of the GitHub release, wrapped for NixOS)";

  inputs.nixpkgs.url = "https://channels.nixos.org/nixos-unstable/nixexprs.tar.xz";

  outputs =
    { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      release = lib.importJSON ./nix/release.json;
      # Only the systems the release ships an AppImage for.
      systems = builtins.attrNames release.assets;
      forAllSystems = f: lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
    in
    {
      overlays.default = final: prev: {
        flowplan-desktop = final.callPackage ./nix/package.nix { };
      };

      packages = forAllSystems (
        system: pkgs: rec {
          flowplan-desktop = pkgs.callPackage ./nix/package.nix { };
          default = flowplan-desktop;
        }
      );

      apps = forAllSystems (
        system: pkgs: {
          default = {
            type = "app";
            program = lib.getExe self.packages.${system}.default;
            meta.description = "Start Flowplan Desktop";
          };
        }
      );

      checks = forAllSystems (
        system: pkgs: {
          # Builds the package and checks what the desktop needs: the
          # command, the desktop entry with the flowplan:// scheme, an icon.
          package =
            let
              app = self.packages.${system}.default;
            in
            pkgs.runCommand "flowplan-desktop-check" { } ''
              test -x ${app}/bin/flowplan
              grep -qx 'Exec=flowplan %U' ${app}/share/applications/flowplan.desktop
              grep -q '^MimeType=.*x-scheme-handler/flowplan;' ${app}/share/applications/flowplan.desktop
              ls ${app}/share/icons/hicolor/*/apps/flowplan.png > /dev/null
              ${pkgs.desktop-file-utils}/bin/desktop-file-validate ${app}/share/applications/flowplan.desktop
              touch $out
            '';
        }
      );

      formatter = forAllSystems (system: pkgs: pkgs.nixfmt);
    };
}
