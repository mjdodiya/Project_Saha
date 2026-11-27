const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const originModulePath = context.originModulePath.replace(/\\/g, "/");
  if (
    platform === "android" &&
    originModulePath.includes("/@libp2p/utils/dist/src/index.js") &&
    moduleName === "./get-thin-waist-addresses.js"
  ) {
    return context.resolveRequest(
      context,
      "./get-thin-waist-addresses.browser.js",
      platform,
    );
  }

  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
