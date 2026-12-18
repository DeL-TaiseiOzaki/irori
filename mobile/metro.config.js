const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

/*
 * The app bundles a few modules of irori's own source (src/core/shared.ts names
 * them). Metro watches those folders, and resolves the packages they import from
 * the app's node_modules, never from a desktop install that may sit beside it.
 */

const app = __dirname;
const desktopSource = path.resolve(app, '../src');
const config = getDefaultConfig(app);

config.watchFolders = [
  path.join(desktopSource, 'domain'),
  path.join(desktopSource, 'remote-control'),
];

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromDesktop = context.originModulePath.startsWith(desktopSource + path.sep);
  const isPackage = !moduleName.startsWith('.') && !path.isAbsolute(moduleName);
  if (fromDesktop && isPackage)
    return context.resolveRequest(
      { ...context, originModulePath: path.join(app, 'index.ts') },
      moduleName,
      platform,
    );
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
