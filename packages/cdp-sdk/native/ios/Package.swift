// swift-tools-version:5.9
// WHIN-MKT CDP SDK for iOS (and macOS): a thin wrapper with the same calls as the TypeScript core.
// `swift run WhinCdpChecks` runs its checks on a Mac without Xcode (no XCTest needed).
import PackageDescription

let package = Package(
    name: "WhinCdp",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [.library(name: "WhinCdp", targets: ["WhinCdp"])],
    targets: [
        .target(name: "WhinCdp"),
        .executableTarget(name: "WhinCdpChecks", dependencies: ["WhinCdp"]),
    ]
)
