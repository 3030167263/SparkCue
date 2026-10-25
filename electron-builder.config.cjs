const { identity, prepareIcon, edit } = require('./scripts/windows-identity.cjs')
const path = require('node:path')
const { writeResourceManifest } = require('./scripts/resource-manifest.cjs')
const base = require('./package.json').build
prepareIcon()
module.exports = {
  ...base,
  productName: identity.productName,
  executableName: identity.executableName,
  copyright: identity.copyright,
  icon: identity.icon,
  artifactName: identity.originalFilename,
  // In the installed builder, true omits UNPACK_DIR_NAME and uses the unique
  // per-launch NSIS $PLUGINSDIR. A shared per-build folder is unsafe on re-launch.
  portable: { ...base.portable, unpackDirName: true },
  extraResources: [...base.extraResources, { from: identity.icon, to: 'assets/windows-application.ico' }],
  // Our resource hook writes all four requested identity strings, including
  // OriginalFilename, which the standard builder deliberately leaves empty.
  win: { ...base.win, executableName: identity.executableName, icon: identity.icon, signAndEditExecutable: false },
  afterPack: async (context) => {
    if (context.electronPlatformName === 'win32') {
      await edit(path.join(context.appOutDir, identity.originalFilename))
      await writeResourceManifest(path.join(context.appOutDir, 'resources'))
    }
  },
  afterAllArtifactBuild: async (context) => {
    for (const file of context.artifactPaths) if (file.toLowerCase().endsWith('.exe')) await edit(file)
  }
}
