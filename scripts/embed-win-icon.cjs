const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function findRcedit() {
  const cacheRoot = path.join(
    process.env.LOCALAPPDATA || '',
    'electron-builder',
    'Cache',
    'winCodeSign',
  );
  if (!cacheRoot || !fs.existsSync(cacheRoot)) return null;
  for (const entry of fs.readdirSync(cacheRoot)) {
    const candidate = path.join(cacheRoot, entry, 'rcedit-x64.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const rcedit = findRcedit();
  if (!rcedit) {
    console.warn('[embed-win-icon] rcedit-x64.exe not found in cache; skipping unpacked exe icon.');
    return;
  }
  const exePath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.exe`,
  );
  const iconPath = path.resolve(__dirname, '../build/icon.ico');
  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath)) return;
  execFileSync(rcedit, [exePath, '--set-icon', iconPath], { stdio: 'inherit' });
  console.log(`[embed-win-icon] Embedded ${iconPath} into ${exePath}`);
};
