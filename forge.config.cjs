const MakerMsi = require('./installer/windows/MakerMsi.cjs');
const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { AutoUnpackNativesPlugin } = require('@electron-forge/plugin-auto-unpack-natives');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

/**
 * Application icons, by the platform being built for.
 *
 * @electron/packager takes a single path with the extension left off and appends
 * the platform's own, and rejects an array on Windows, so it cannot be given a
 * whole set at once.
 *
 * Only Windows is listed. Linux is absent because packager does not use an icon
 * there at all — a Linux app's icon comes from the .desktop file, which maker-deb
 * writes from its own icon option below. macOS is absent because resources/ has
 * no .icns; the darwin zip is a by-product, not a shipped player.
 *
 * The path is extension-less on purpose. Do not add one.
 */
const ICON_PATHS = {
  win32: 'resources/windows/icon',
};

/**
 * The platform Forge is building for: its --platform argument when given, and
 * otherwise the machine running the build, which is what Forge itself defaults to.
 *
 * @return {string} A Node platform name.
 */
function targetPlatform() {
  const flag = process.argv.indexOf('--platform');
  return flag !== -1 && process.argv[flag + 1] ?
    process.argv[flag + 1] :
    process.platform;
}

/**
 * The prebuilt binary families better-sqlite3 ships. It carries one for every
 * platform it supports, not just the one being built for.
 */
const PREBUILD_FAMILIES = ['darwin', 'linux', 'linuxmusl', 'win32'];

/**
 * An ignore pattern dropping every better-sqlite3 prebuilt binary that cannot run
 * on the platform being built for.
 *
 * Worth keeping even though they are only a few megabytes each. Signing sweeps the
 * package for .node files, and SignTool fails the whole build on a Mach-O or ELF
 * file rather than skipping it, so a Windows release cannot be signed while they
 * are present. Enabling asar would not help: native modules are unpacked to
 * app.asar.unpacked and are still on disk to be found.
 *
 * @return {RegExp} Matched against paths relative to the project root.
 */
function foreignPrebuilds() {
  const target = targetPlatform();

  // A glibc Linux build and a musl one are both 'linux' to Node, and the player
  // ships as both a .deb and a snap, so neither can be dropped.
  const keep = target === 'linux' ? ['linux', 'linuxmusl'] : [target];
  const drop = PREBUILD_FAMILIES.filter((family) => !keep.includes(family));

  return new RegExp(
    `^/node_modules/better-sqlite3/prebuilds/(${drop.join('|')})-`);
}

module.exports = {
  packagerConfig: {
    // Onda (4.0.13-onda.32): app in un archivio ASAR, con il controllo d'integrità (fuse sotto); i moduli nativi
    // (better-sqlite3) restano fuori, in app.asar.unpacked (plugin auto-unpack-natives)
    asar: true,
    ignore: [
      /^\/src/,
      /(.eslintrc.js)|(.gitignore)|(electron.vite.config.js)|(forge.config.cjs)|(tsconfig.*)/,
      /.vscode/,
      /.idea/,
      /.github/,
      '^/installer($|/)',
      '^/parts($|/)',
      '^/stage($|/)',
      '^/prime($|/)',
      '^/.snapcraft($|/)',
      foreignPrebuilds(),
    ],
    icon: ICON_PATHS[targetPlatform()],
    // Onda: aggiornatori automatici (resources/updater/), avviati come amministratore dall'attività pianificata
    // (Windows) o dall'unità systemd (Linux) che crea l'installer scaricato da Onda
    extraResource: ['installer/updater',
      // Onda: server VNC per il controllo remoto (TightVNC, GPLv2), scaricato dal workflow di build in installer/vnc
      ...(targetPlatform() === 'win32' ? ['installer/vnc'] : [])],
  },
  rebuildConfig: {},
  // Onda (4.0.13-onda.32): fuse di Electron. Il player parte solo dal suo archivio ASAR e, su Windows, controlla
  // che non sia stato modificato (EnableEmbeddedAsarIntegrityValidation: su Linux Electron non lo fa). L'eseguibile del
  // player non fa da interprete Node per altri
  // (ELECTRON_RUN_AS_NODE), non legge NODE_OPTIONS e non accetta --inspect: chi può lanciare programmi come l'utente
  // dello schermo non lo usa per eseguire codice suo né per leggere la memoria del player con un debugger. Il server
  // della coda parte con utilityProcess, che non ne ha bisogno. Prova su Windows nel workflow di build: il player
  // parte, e con un byte dell'archivio cambiato si rifiuta di partire.
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
  makers: [
    // The machine-wide Windows installer, which also replaces the legacy .NET
    // player in place. See installer/windows/.
    new MakerMsi({}, ['win32']),
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: {
        options: {
          // Onda: nome mostrato nel menu; eseguibile, cartella dei dati e pacchetto restano "onda-player"
          productName: 'Onda Player',
          genericName: 'Digital Signage Player',
          icon: 'resources/linux/icons/512x512.png',
          maintainer: 'Onda',
          homepage: 'https://github.com/gwfpg-code/onda-player',
          // Onda: server VNC per il controllo remoto dalla console (solo su richiesta, solo 127.0.0.1)
          depends: ['x11vnc'],
        },
      },
    },
  ],
};
