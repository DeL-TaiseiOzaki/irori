/**
 * @jest-environment node
 */

import { expect, test } from '@jest/globals';

const { addUploadSigning } = require('../plugins/with-upload-signing') as {
  addUploadSigning(gradle: string): string;
};

// The parts of the generated app/build.gradle (Expo SDK 58 template) the plugin edits.
const template = `def jscFlavor = 'io.github.react-native-community:jsc-android:2026004.+'

android {
    namespace 'io.github.deltaiseiozaki.irori'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

test('a release build takes the upload key when given one, and only then', () => {
  const gradle = addUploadSigning(template);
  expect(gradle).toContain("def uploadStoreFile = System.getenv('IRORI_UPLOAD_STORE_FILE')");
  expect(gradle).toMatch(/signingConfigs \{\n {8}if \(uploadStoreFile\) \{\n {12}upload \{/);
  const [debugType, releaseType] = gradle.split('    buildTypes {')[1].split('        release {');
  expect(debugType).toContain('signingConfig signingConfigs.debug');
  expect(releaseType).toContain(
    'signingConfig uploadStoreFile ? signingConfigs.upload : signingConfigs.debug',
  );
  expect(releaseType).not.toContain('signingConfig signingConfigs.debug');
  for (const name of ['STORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) {
    expect(gradle).toContain(`uploadSetting('IRORI_UPLOAD_${name}')`);
  }
});

test('applying it twice changes nothing more', () => {
  const once = addUploadSigning(template);
  expect(addUploadSigning(once)).toBe(once);
});

test('a template without the places it edits stops the prebuild', () => {
  expect(() =>
    addUploadSigning(template.replace('        release {', '        staging {')),
  ).toThrow(/release build type/);
  expect(() => addUploadSigning(template.replace('    signingConfigs {\n', ''))).toThrow(
    /signingConfigs/,
  );
  expect(() =>
    addUploadSigning(
      template.replace(
        '            signingConfig signingConfigs.debug\n            minify',
        '            minify',
      ),
    ),
  ).toThrow(/debug signing in the release build type/);
});
