/*
 * Expo reads app.json and passes it here. Google Play refuses a bundle whose
 * versionCode is not above every one uploaded before, so the release workflow
 * sets IRORI_ANDROID_VERSION_CODE; a local build keeps app.json's.
 */

// The largest versionCode Google Play accepts.
const largestVersionCode = 2100000000;

module.exports = ({ config }) => {
  const given = process.env.IRORI_ANDROID_VERSION_CODE;
  if (given === undefined || given === '') return config;
  const versionCode = /^[1-9][0-9]{0,9}$/.test(given) ? Number(given) : NaN;
  if (!(versionCode <= largestVersionCode)) {
    throw new Error(
      `IRORI_ANDROID_VERSION_CODE must be a whole number from 1 to ${largestVersionCode}; it is "${given}".`,
    );
  }
  return { ...config, android: { ...config.android, versionCode } };
};
