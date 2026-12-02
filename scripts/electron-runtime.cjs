// Windows Smart App Control accepts the 45.4.1 development binary on our test PC.
const electronPackage = process.platform === 'win32' ? 'electron-windows' : 'electron';
module.exports = electronPackage;

if (require.main === module) {
  if (process.argv[2] === '--install') {
    const includeDev = (process.env.npm_config_include || '').split(/\s+/).includes('dev');
    const productionOnly = process.env.NODE_ENV === 'production' && !includeDev;
    if (!productionOnly && !process.env.ELECTRON_SKIP_BINARY_DOWNLOAD && !process.env.ELECTRON_OVERRIDE_DIST_PATH) {
      require(electronPackage + '/install.js');
    }
  } else {
    require(electronPackage + '/cli.js');
  }
}
