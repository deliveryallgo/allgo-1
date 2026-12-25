const path = require('path');
const { withNxMetro } = require('@nx/expo');
// Expo SDK 55+ ships Metro via `@expo/metro`. `getDefaultConfig` and
// `mergeConfig` must come from the Expo-provided Metro instance.
const { getDefaultConfig } = require('expo/metro-config');
const { mergeConfig } = require('@expo/metro/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const defaultConfig = getDefaultConfig(__dirname);
const { assetExts, sourceExts } = defaultConfig.resolver;

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('metro-config').MetroConfig}
 */
const customConfig = {
  cacheVersion: 'mobile-customer',
  maxWorkers: 2,
  transformer: {
    babelTransformerPath: require.resolve('react-native-svg-transformer'),
  },
  resolver: {
    assetExts: assetExts.filter((ext) => ext !== 'svg'),
    sourceExts: [...sourceExts, 'cjs', 'mjs', 'svg'],
  },
};

const nxConfig = withNxMetro(mergeConfig(defaultConfig, customConfig), {
  // Change this to true to see debugging info.
  // Useful if you have issues resolving modules
  debug: false,
  // all the file extensions used for imports other than 'ts', 'tsx', 'js', 'jsx', 'json'
  extensions: [],
  // Specify folders to watch, in addition to Nx defaults (workspace libraries and node_modules)
  watchFolders: [],
});

const finalConfig = withUniwindConfig(nxConfig, {
  cssEntryFile: './global.css',
  dtsFile: './src/uniwind-types.d.ts',
});

const appHeroUiDir = path.dirname(require.resolve('heroui-native/package.json'));
const appSrcDir = path.join(__dirname, 'src');
const upstreamResolveRequest = finalConfig.resolver?.resolveRequest;
finalConfig.resolver = {
  ...finalConfig.resolver,
  extraNodeModules: {
    ...finalConfig.resolver?.extraNodeModules,
    '@': appSrcDir,
  },
  resolveRequest: (context, moduleName, platform) => {
    if (moduleName.startsWith('@/')) {
      const target = path.join(appSrcDir, moduleName.slice(2));
      const relativeTarget = path
        .relative(path.dirname(context.originModulePath), target)
        .replace(/\\/g, '/');
      const normalized = relativeTarget.startsWith('.') ? relativeTarget : `./${relativeTarget}`;
      return context.resolveRequest(context, normalized, platform);
    }
    if (moduleName === 'heroui-native' || moduleName.startsWith('heroui-native/')) {
      const nextContext = {
        ...context,
        originModulePath: path.join(appHeroUiDir, 'index.js'),
      };
      if (upstreamResolveRequest) {
        return upstreamResolveRequest(nextContext, moduleName, platform);
      }
      return context.resolveRequest(nextContext, moduleName, platform);
    }
    if (upstreamResolveRequest) {
      return upstreamResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  },
};

function withConcurrencyLimit(store, maxConcurrent = 64) {
  let active = 0;
  const queue = [];
  const run = (fn) =>
    new Promise((resolve, reject) => {
      const execute = () => {
        active++;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            active--;
            const next = queue.shift();
            if (next) next();
          });
      };
      if (active < maxConcurrent) {
        execute();
      } else {
        queue.push(execute);
      }
    });

  return {
    get: (key) => run(() => store.get(key)),
    set: (key, value) => run(() => store.set(key, value)),
    clear: () => store.clear(),
  };
}

const workspaceRoot = path.resolve(__dirname, '../../..');
finalConfig.watchFolders = [
  path.join(workspaceRoot, 'node_modules'),
  path.join(workspaceRoot, 'libs'),
  path.join(workspaceRoot, 'packages'),
];

const existingBlockList = finalConfig.resolver?.blockList;
const extraBlockList = [
  /[/\\]libs[/\\][^/\\]+[/\\]dist[/\\]/,
  /[/\\]packages[/\\](?:ui[/\\])?[^/\\]+[/\\]dist[/\\]/,
  /[/\\]packages[/\\]ui[/\\]web[/\\]/,
  /[/\\]android[/\\](?:build|\.gradle)[/\\]/,
  /[/\\]__tests__[/\\]/,
  /\.(?:spec|test)\.[jt]sx?$/,
];
finalConfig.resolver = {
  ...finalConfig.resolver,
  blockList: [
    ...(Array.isArray(existingBlockList)
      ? existingBlockList
      : existingBlockList
        ? [existingBlockList]
        : []),
    ...extraBlockList,
  ],
};

if (Array.isArray(finalConfig.cacheStores)) {
  finalConfig.cacheStores = finalConfig.cacheStores.map((store) =>
    withConcurrencyLimit(store, 12),
  );
}

module.exports = finalConfig;
