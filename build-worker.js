const webpack = require("webpack");
const config = require("./webpack.worker.config");

const compiler = webpack(config);
compiler.run((error, stats) => {
  const finish = (code) => {
    compiler.close((closeError) => {
      if (closeError) {
        console.error(closeError);
        process.exitCode = 1;
      } else {
        process.exitCode = code;
      }
    });
  };

  if (error) {
    console.error(error);
    finish(1);
    return;
  }
  if (!stats) {
    console.error("Webpack no devolvió resultados de compilación.");
    finish(1);
    return;
  }

  console.log(
    stats.toString({
      colors: Boolean(process.stdout.isTTY),
      modules: false,
    }),
  );
  finish(stats.hasErrors() ? 1 : 0);
});
