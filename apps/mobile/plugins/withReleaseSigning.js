// Config plugin: sign local Android release builds with an upload keystore
// whose location and passwords come from environment variables at Gradle time:
//   MM_UPLOAD_STORE_FILE, MM_UPLOAD_STORE_PASSWORD, MM_UPLOAD_KEY_ALIAS, MM_UPLOAD_KEY_PASSWORD
// Nothing secret is written into the project. If the variables are absent
// (for example on EAS, which manages its own keystore) Gradle falls back to
// the default debug signing that prebuild generates.
const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER = "// mm-release-signing";

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    src = src.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARKER}
        if (System.getenv("MM_UPLOAD_STORE_FILE")) {
            release {
                storeFile file(System.getenv("MM_UPLOAD_STORE_FILE"))
                storePassword System.getenv("MM_UPLOAD_STORE_PASSWORD")
                keyAlias System.getenv("MM_UPLOAD_KEY_ALIAS")
                keyPassword System.getenv("MM_UPLOAD_KEY_PASSWORD")
            }
        }`,
    );
    src = src.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig System.getenv("MM_UPLOAD_STORE_FILE") ? signingConfigs.release : signingConfigs.debug`,
    );
    cfg.modResults.contents = src;
    return cfg;
  });
};
