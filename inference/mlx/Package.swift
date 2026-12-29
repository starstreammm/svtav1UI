// swift-tools-version: 6.3
import PackageDescription

let package = Package(
    name: "SVTMLX",
    platforms: [.macOS(.v14)],
    products: [.library(name: "svt_mlx", type: .dynamic, targets: ["SVTMLX"])],
    dependencies: [
        // Keep the native MLX kernels in sync with the prebuilt Metal library in build.sh.
        .package(url: "https://github.com/ml-explore/mlx-swift", exact: "0.33.0"),
        .package(url: "https://github.com/ml-explore/mlx-swift-lm", exact: "3.33.0"),
        .package(url: "https://github.com/huggingface/swift-transformers", from: "1.3.0"),
    ],
    targets: [
        .target(
            name: "SVTMLX",
            dependencies: [
                .product(name: "MLX", package: "mlx-swift"),
                .product(name: "MLXLLM", package: "mlx-swift-lm"),
                .product(name: "MLXLMCommon", package: "mlx-swift-lm"),
                .product(name: "MLXHuggingFace", package: "mlx-swift-lm"),
                .product(name: "Tokenizers", package: "swift-transformers"),
            ])
    ]
)
