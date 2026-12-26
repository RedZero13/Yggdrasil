// electron-builder --config scripts/fixes.cjs    packages the "Newest fixes first" edition. Run scripts/standard.mjs first.
module.exports = require('./on-standard.cjs').onStandard(require('../package.json').build);
