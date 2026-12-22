// swift-tools-version:5.9
// The helper that keeps a secret behind Touch ID for Flowplan (touch-id.js).
// Built on the macOS runner of the release workflow (and of native.yml):
//   swift build -c release --arch arm64 --arch x86_64
import PackageDescription

let package = Package(
  name: "touch-id",
  platforms: [.macOS(.v12)],
  targets: [
    .executableTarget(name: "touch-id", path: "Sources/touch-id")
  ]
)
