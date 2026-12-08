// Build-time additions on top of app.json.
const { withProjectBuildGradle } = require('expo/config-plugins');

// Building the APK on Windows: React Native's C++ code is compiled with CMake,
// whose object-file paths (build folder + full source path) pass Windows'
// 260-character limit. CMake shortens such paths with a hash once they exceed
// CMAKE_OBJECT_PATH_MAX, but when cross-compiling for Android it assumes
// Android's much higher limit and never does. Setting it explicitly fixes the
// "Filename longer than 260 characters" ninja error. Only added on Windows.
const MARK = '// claudex: windows-cmake-object-path';
const withWindowsCmakePaths = (config) =>
  withProjectBuildGradle(config, (cfg) => {
    if (process.platform !== 'win32' || cfg.modResults.contents.includes(MARK)) return cfg;
    const block = `${MARK}
subprojects { sub ->
  ['com.android.application', 'com.android.library'].each { id ->
    sub.plugins.withId(id) {
      sub.android.defaultConfig.externalNativeBuild.cmake.arguments('-DCMAKE_OBJECT_PATH_MAX=250')
    }
  }
}

`;
    cfg.modResults.contents = cfg.modResults.contents.replace('apply plugin: "expo-root-project"', `${block}apply plugin: "expo-root-project"`);
    return cfg;
  });

// Test builds (Expo Go, development, preview APK) may talk to a backend over
// plain http:// on the local Wi-Fi, e.g. http://192.168.1.20:3000. Android
// blocks that in release builds unless it is allowed here. Production builds
// keep it blocked and must use an https:// server.
module.exports = ({ config }) => {
  const production = process.env.EAS_BUILD_PROFILE === 'production';
  return withWindowsCmakePaths({
    ...config,
    plugins: [...(config.plugins ?? []), ['expo-build-properties', { android: { usesCleartextTraffic: !production } }]],
  });
};
