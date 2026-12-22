const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Xcode's build output (gigabytes of intermediates) is never bundled; keep Metro from indexing it.
config.resolver.blockList = [...[].concat(config.resolver.blockList ?? []), /^ios[\\/]build$/];

module.exports = config;
