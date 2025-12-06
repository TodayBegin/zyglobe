const path = require("path");

module.exports = {
  mode: "production",
  entry: ["./src/data_globe.js"],
  devtool: "source-map",
  devServer: {
    contentBase: "./",
    writeToDisk: true,
  },
  plugins: [],
  module: {
    rules: [
      {
        test: /\.geojson$/i,
        type: "json",
      },
      {
        test: /\.(png|jpe?g|jpg)$/i,
        loader: "file-loader",
        options: {
          name: "[path][name].[ext]",
          outputPath: "./assets",
        },
      },
    ],
  },
  output: {
    filename: "main.js",
    path: path.resolve(__dirname, "dist"),
  },
};
