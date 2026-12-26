// Runs inside electron-builder. Order matters: Widevine's signature covers the binary, so fuses are flipped
// first. On macOS it goes before code signing, on Windows after.
const { execFileSync } = require('node:child_process');

const { fixes } = require('../resources/engines.json');

function widevineSign(dir, { packager }) {
  if (packager.config.electronVersion === fixes.version) return; // The standard engine plays no protected video.
  if (!process.env.EVS_ACCOUNT_NAME) {
    console.warn('  • No EVS account set: streaming services will refuse to play in this build.');
    return;
  }
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'castlabs_evs.vmp', 'sign-pkg', dir], { stdio: 'inherit' });
}

exports.afterPack = async (context) => {
  await context.packager.addElectronFuses(context, {
    version: '1', // FuseVersion.V1
    0: false, // RunAsNode
    1: true, // EnableCookieEncryption
    2: false, // EnableNodeOptionsEnvironmentVariable
    3: false, // EnableNodeCliInspectArguments
    5: true, // OnlyLoadAppFromAsar
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin',
  });
  const { electronPlatformName: os, appOutDir } = context;
  if (os === 'darwin' || (os === 'win32' && !process.env.CSC_LINK)) widevineSign(appOutDir, context);
};
exports.afterSign = async (context) => { if (context.electronPlatformName === 'win32') widevineSign(context.appOutDir, context); };
