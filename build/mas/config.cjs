// electron-builder's configuration of the Mac App Store version:
//   npx electron-builder --mac --config build/mas/config.cjs --publish never
// package.json's `build` with what the store asks for on top. The regular
// builds (release.yml) never read this file.
//
// - The bundle ID is the iPhone app's: one entry in the App Store for iPhone,
//   iPad, Apple TV and Mac (a universal purchase). macOS therefore treats it
//   and the download from flowplan.org (app.flowplan.desktop) as two apps,
//   each with its own data, permissions and sign-in.
// - One universal app (Apple silicon and Intel).
// - No updater in the package.
//
// FLOWPLAN_STORE_BUILD_NUMBER: CFBundleVersion, higher with every upload.
// FLOWPLAN_MAS_PROFILE: the Mac App Store provisioning profile.
// FLOWPLAN_MAS_ADHOC=1: signed for this Mac alone, without certificate or
// installer – what CI starts to see the app run in the sandbox.
const { build, version } = require("../../package.json");

const BUNDLE_ID = "app.flowplan.mobile";
// Chromium's processes find each other under a name that starts with the
// team; the sandbox allows it through an app group of that name. A real
// signature brings both along, ad hoc they are made up (sign-helpers.sh).
const ADHOC_TEAM = "FLOWPLANCI";

function config(env) {
  const adhoc = env.FLOWPLAN_MAS_ADHOC === "1";
  const number = env.FLOWPLAN_STORE_BUILD_NUMBER || "1";
  if (!/^[1-9]\d{0,17}$/.test(number)) throw new Error(`FLOWPLAN_STORE_BUILD_NUMBER is a whole number, not "${number}"`);
  const { hardenedRuntime, entitlements, entitlementsInherit, ...mac } = build.mac;
  return {
    ...build,
    appId: BUNDLE_ID,
    buildVersion: number,
    files: [...build.files, "!node_modules/electron-updater/**"],
    directories: { ...build.directories, output: "dist-mas" },
    publish: null,
    mac: {
      ...mac,
      target: [{ target: adhoc ? "mas-dev" : "mas", arch: ["universal"] }],
      artifactName: "Flowplan-${version}-mac-app-store.${ext}",
      notarize: false,
      // The store takes three numbers only: a beta goes up as its release.
      bundleShortVersion: version.replace(/-.*$/, ""),
      extraResources: [...mac.extraResources, { from: "build/mas/PrivacyInfo.xcprivacy", to: "PrivacyInfo.xcprivacy" }],
      extendInfo: {
        ...mac.extendInfo,
        // HTTPS and the system's encryption only, as the iPhone app says.
        ITSAppUsesNonExemptEncryption: false,
        ...(adhoc ? { ElectronTeamID: ADHOC_TEAM } : {}),
      },
    },
    mas: {
      hardenedRuntime: false,
      entitlements: "build/mas/entitlements.plist",
      entitlementsInherit: "build/mas/entitlements.inherit.plist",
      ...(env.FLOWPLAN_MAS_PROFILE ? { provisioningProfile: env.FLOWPLAN_MAS_PROFILE } : {}),
      ...(adhoc ? { identity: "-", preAutoEntitlements: false, entitlements: "build/mas/entitlements.adhoc.plist" } : {}),
    },
  };
}

module.exports = config(process.env);
