// Runs inside electron-builder. Order matters: Widevine's signature covers the binary, so fuses are flipped
// first. On macOS it goes before code signing, on Windows after.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const { fixes } = require('../resources/engines.json');

function widevineSign(dir, { packager }) {
  if (packager.config.electronVersion === fixes.version) return; // The standard engine plays no protected video.
  if (!process.env.EVS_ACCOUNT_NAME) {
    console.warn('  • No EVS account set: streaming services will refuse to play in this build.');
    return;
  }
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'castlabs_evs.vmp', 'sign-pkg', dir], { stdio: 'inherit' });
}

/** AirPlay belongs to macOS's own player, so that part is built on a Mac, with Apple's compiler. Without it, everything else still works. */
function airplay({ appOutDir, arch, packager }) {
  if (process.platform !== 'darwin') { console.warn('  • Not on a Mac: this build has no AirPlay player for videos.'); return; }
  const to = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents/MacOS/Yggdrasil AirPlay');
  const cpu = { 1: 'x86_64', 3: 'arm64' }[arch]; // electron-builder's own numbers
  execFileSync('xcrun', ['swiftc', '-O', '-target', `${cpu}-apple-macos12.0`, path.join(__dirname, '../native/AirPlay.swift'), '-o', to], { stdio: 'inherit' });
}

exports.afterPack = async (context) => {
  if (context.electronPlatformName === 'darwin') airplay(context); // Before anything is signed.
  // castLabs signs its own engine with this one set of fuses, all eight as they are here, or untouched. Any other is refused.
  await context.packager.addElectronFuses(context, {
    version: '1', // FuseVersion.V1
    0: false, // RunAsNode
    1: true, // EnableCookieEncryption
    2: false, // EnableNodeOptionsEnvironmentVariable
    3: false, // EnableNodeCliInspectArguments
    4: true, // EnableEmbeddedAsarIntegrityValidation: on Mac and Windows the app won't start if its code was altered.
    5: true, // OnlyLoadAppFromAsar
    6: false, // LoadBrowserProcessSpecificV8Snapshot
    7: true, // GrantFileProtocolExtraPrivileges
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin' && process.platform === 'darwin', // Packed elsewhere, it's signed afterwards.
  });
  const { electronPlatformName: os, appOutDir } = context;
  if (os === 'darwin' || (os === 'win32' && !process.env.CSC_LINK)) widevineSign(appOutDir, context);
};
exports.afterSign = async (context) => { if (context.electronPlatformName === 'win32') widevineSign(context.appOutDir, context); };
