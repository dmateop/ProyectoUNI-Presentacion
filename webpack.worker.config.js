const path = require("node:path");

module.exports = {
  mode: "production",
  target: "electron-main",
  entry: "./src/main/workers/execution-worker.ts",
  output: {
    path: path.resolve(__dirname, "dist/main/workers"),
    filename: "execution-worker.js",
    library: { type: "commonjs2" },
  },
  module: {
    rules: [
      {
        test: /native_modules[/\\].+\.node$/,
        use: "node-loader",
      },
      {
        test: /[/\\]node_modules[/\\].+\.(m?js|node)$/,
        parser: { amd: false },
        use: {
          loader: "@vercel/webpack-asset-relocator-loader",
          options: { outputAssetBase: "native_modules" },
        },
      },
      {
        test: /\.tsx?$/,
        exclude: /(node_modules|\.webpack)/,
        use: {
          loader: "ts-loader",
          options: {
            configFile: "tsconfig.worker.json",
            transpileOnly: true,
          },
        },
      },
    ],
  },
  resolve: {
    extensions: [".js", ".ts", ".json"],
  },
};
