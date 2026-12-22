// swift-tools-version:5.9
// The helper that reads the Mac's calendars for Flowplan (device-calendars.js).
// Built on the macOS runner of the release workflow (and of native.yml):
//   swift build -c release --arch arm64 --arch x86_64
// EventKit's full access (requestFullAccessToEvents) is macOS 14; older
// systems use the old request. Needs an SDK of macOS 14 or newer.
import PackageDescription

let package = Package(
  name: "device-calendars",
  platforms: [.macOS(.v12)],
  targets: [
    .executableTarget(name: "device-calendars", path: "Sources/device-calendars")
  ]
)
