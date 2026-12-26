// How packaging differs for the "Newest fixes first" edition: the same browser on the standard engine, updated from its own channel.
const { fixes } = require('../resources/engines.json');

const onStandard = (build) => ({
  ...build,
  electronVersion: fixes.version,
  electronDist: '.standard/node_modules/electron/dist',
  directories: { ...build.directories, output: 'dist/fixes' },
  artifactName: '${productName}-${version}-fixes-${os}-${arch}.${ext}',
  mac: { ...build.mac, artifactName: '${productName}-${version}-fixes-mac-${arch}.${ext}' },
  ...(build.publish && { publish: { ...build.publish, channel: 'fixes' } }),
});
module.exports = { onStandard };
