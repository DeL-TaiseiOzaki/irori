const { withAppBuildGradle } = require('expo/config-plugins');

/*
 * Signs release builds with the Google Play upload key when the build's
 * environment names one, and with the generated project's debug key otherwise.
 *
 *   IRORI_UPLOAD_STORE_FILE      the upload keystore (absolute path)
 *   IRORI_UPLOAD_STORE_PASSWORD  its password
 *   IRORI_UPLOAD_KEY_ALIAS       the key's alias
 *   IRORI_UPLOAD_KEY_PASSWORD    the key's password (a PKCS12 store's own password)
 *
 * The key never enters the repository or the generated project: the release
 * workflow writes it to the runner's temporary folder and passes these. A
 * store file without the other three stops the build instead of falling back
 * to the debug key. Prebuild fails if the template no longer has the places
 * this edits, so a release can never be debug-signed by a silent no-op.
 */

const marker = 'with-upload-signing';

const helper = `// ${marker} (mobile/plugins/with-upload-signing.js): the Google Play upload key.
def uploadStoreFile = System.getenv('IRORI_UPLOAD_STORE_FILE')
def uploadSetting = { String name ->
    def value = System.getenv(name)
    if (!value) {
        throw new GradleException("IRORI_UPLOAD_STORE_FILE is set but \${name} is not.")
    }
    return value
}

android {`;

const signingConfig = `    signingConfigs {
        if (uploadStoreFile) {
            upload {
                storeFile file(uploadStoreFile)
                storePassword uploadSetting('IRORI_UPLOAD_STORE_PASSWORD')
                keyAlias uploadSetting('IRORI_UPLOAD_KEY_ALIAS')
                keyPassword uploadSetting('IRORI_UPLOAD_KEY_PASSWORD')
            }
        }
`;

const releaseSigning =
  'signingConfig uploadStoreFile ? signingConfigs.upload : signingConfigs.debug';

function replaceOnce(text, find, replacement, what) {
  const at = text.indexOf(find);
  if (at < 0 || text.indexOf(find, at + 1) >= 0) {
    throw new Error(`${marker}: app/build.gradle no longer has exactly one ${what}.`);
  }
  return text.slice(0, at) + replacement + text.slice(at + find.length);
}

/** The app module's build.gradle with the upload signing added; unchanged when already added. */
function addUploadSigning(gradle) {
  if (gradle.includes(marker)) return gradle;
  let result = replaceOnce(gradle, '\nandroid {', `\n${helper}`, '`android {` block');
  result = replaceOnce(result, '    signingConfigs {\n', signingConfig, '`signingConfigs {` block');
  const buildTypes = result.indexOf('    buildTypes {');
  const release = buildTypes < 0 ? -1 : result.indexOf('        release {', buildTypes);
  if (release < 0) {
    throw new Error(`${marker}: app/build.gradle no longer has a release build type.`);
  }
  const before = result.slice(0, release);
  const after = replaceOnce(
    result.slice(release),
    'signingConfig signingConfigs.debug',
    releaseSigning,
    'debug signing in the release build type',
  );
  return before + after;
}

function withUploadSigning(config) {
  return withAppBuildGradle(config, (gradleConfig) => {
    if (gradleConfig.modResults.language !== 'groovy') {
      throw new Error(`${marker}: app/build.gradle is not Groovy.`);
    }
    gradleConfig.modResults.contents = addUploadSigning(gradleConfig.modResults.contents);
    return gradleConfig;
  });
}

module.exports = withUploadSigning;
module.exports.addUploadSigning = addUploadSigning;
