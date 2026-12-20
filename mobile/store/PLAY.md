# irori for Android on Google Play

How the Android app gets from this repository to a Google Play download. The
repository holds the build, the listing and the answers; the Play Console
account, the upload key and every submission belong to the owner.

| Step | Who | Where |
| --- | --- | --- |
| 1. Create the developer account; choose the application ID | Owner | [Account and ID](#1-the-developer-account-and-the-application-id) |
| 2. Create the upload key and store it as repository secrets | Owner | [The upload key](#2-the-upload-key) |
| 3. Build a signed app bundle | Owner dispatches; CI builds | [Build a bundle](#3-build-a-bundle) |
| 4. Create the app, release it to internal testing | Owner | [Play Console](#4-create-the-app-and-test-it-internally) |
| 5. Declarations: privacy policy, data safety, content rating… | Owner, with the answers below | [App content](#5-app-content) |
| 6. Store listing: texts, graphics, screenshots | Owner uploads; texts and graphics are here | [Store listing](#6-store-listing) |
| 7. Closed test, then production | Owner | [To production](#7-to-production) |

Requirements quoted here were checked on 2026-12-18. Google changes them; the
Play Console's own wording wins where it differs.

## 1. The developer account and the application ID

**Account type.**

- *Personal*: a personal account created after 2023-11-13 must run a **closed
  test with at least 12 testers opted in for 14 days in a row** before it can
  apply for production. Internal testing does not count toward it. A new
  personal account must also prove access to a real Android phone (step 6
  below) before any app can be made available.
- *Organization*: needs a D-U-N-S number and the organization's registration
  documents; neither the testing requirement nor the phone check applies.

**Creating it.** Signing up is open to people of 18 and over.

1. Open <https://play.google.com/console/signup>, signed in with the Google
   account that should own the developer account.
2. Choose the account type.
3. Enter the developer name, the contact email address and phone number
   (each confirmed with a code), and the address. The developer name and the
   contact email address are shown on the store.
4. Accept the terms and pay the one-time USD 25 by card (prepaid cards are
   refused).
5. Verify your identity with an official ID document. The fee is not refunded
   if the information is judged invalid.
6. *Personal accounts*: on the Play Console Home page, open **Verify that you
   have access to an Android mobile device**. Scan its QR code to install the
   Play Console app on a non-rooted phone running Android 10 or later, sign in
   as the account owner, select the account and tap **Verify**. The phone
   number is not collected.

Identity verification also covers Android developer verification: Play
registers the package name of an app created in Play Console since March
2026 to the account automatically ([below](#also-required-by-google-play)).

**Application ID.** `app.json` sets `io.github.deltaiseiozaki.irori`, the same
ID as the desktop app's bundle ID. Once a bundle is uploaded, the ID can never
change on Google Play. Change `expo.android.package` (and `expo.ios.bundleIdentifier`
to match) before the first upload if the app should carry another, for example
one under `irori-ai.com`.

## 2. The upload key

Google Play keeps the key that signs the app on phones (Play App Signing). The
owner keeps an *upload key*, which proves that a bundle comes from them. If it
is lost, Play can reset it on request; it is still worth a backup.

On the owner's own computer (JDK's `keytool`):

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore irori-upload.keystore \
  -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

Keep the file and its password in a password manager. Never commit it: the
app's `.gitignore` ignores `*.keystore` and `*.jks`, but the file does not
belong in the checkout at all. Then store it as repository secrets:

```sh
base64 < irori-upload.keystore | tr -d '\n' | gh secret set ANDROID_UPLOAD_KEYSTORE_BASE64 --repo DeL-TaiseiOzaki/irori
gh secret set ANDROID_UPLOAD_KEYSTORE_PASSWORD --repo DeL-TaiseiOzaki/irori
```

The second command asks for the password. `ANDROID_UPLOAD_KEY_ALIAS` and
`ANDROID_UPLOAD_KEY_PASSWORD` are needed only for an alias other than `upload`
or a key password different from the keystore's.

## 3. Build a bundle

Run **Build the Android app for Google Play** (`.github/workflows/mobile-release.yml`)
from the Actions tab, or:

```sh
gh workflow run mobile-release.yml --repo DeL-TaiseiOzaki/irori --ref main
```

It type-checks and tests the app, generates the Android project, and builds
an app bundle for `armeabi-v7a`, `arm64-v8a` and `x86_64`, signed with the
upload key (`plugins/with-upload-signing.js`). It fails if the bundle is
signed by anything else. The artifact `irori-android-play-<versionCode>` holds
`app-release.aab` and R8's `mapping.txt`; the run's summary shows the commit,
versionName, versionCode and the upload key's SHA-256.

- **versionCode** must exceed every bundle uploaded before. The workflow uses
  its run number unless `version_code` is given (`app.config.js`).
- **versionName** is `expo.version` in `app.json`; raise it for a release
  users should tell apart.

A build without the secrets, as in `mobile.yml` and locally, is signed with the
generated project's debug key, which Play rejects.

## 4. Create the app and test it internally

1. Play Console → **Create app**: name `irori リモート`, default language
   Japanese (`ja-JP`), **App**, **Free**. Accept the declarations. Then check
   on the **Android developer verification** page that the package name shows
   as registered; register it there by hand only if it does not.
2. **Testing → Internal testing → Create new release.** Keep **Google-generated
   key** for Play App Signing. Upload `app-release.aab`, and under the release
   attach `mapping.txt` as the deobfuscation file if asked.
3. Add a tester list (Google accounts' email addresses), roll out, and open the
   opt-in link on the phone to install from Play.

Internal testing needs no review. Try the app on a real phone here: pair,
follow a run, answer a request, stop, send, and reconnect after leaving the
app. This is also where the store screenshots come from.

## 5. App content

**Privacy policy**: `https://irori-ai.com/docs/ja/privacy/` (English:
`https://irori-ai.com/docs/en/privacy/`). The page is part of the website;
dispatch **Publish download website** after it reaches `main` so it is live
before any review.

**App access**: *All or some functionality is restricted.* The app needs irori
on a computer; there is no account to give the reviewer. Instructions:

> The app is a remote for irori, a desktop app (https://irori-ai.com/), running
> on the user's own computer; it has no account. The phone and the computer
> reach each other through irori's relay, on any network. To try it, install
> irori on a Windows or Apple silicon Mac computer, open Settings → Agents →
> Remote control, turn remote control on, press Pair, and scan the QR code with
> the app. A video of this flow: <link>.

Record that video on the phone during internal testing (Android's screen
recorder) and link it there.

**Ads**: No. **Advertising ID**: not used (the app does not declare `AD_ID`).

**Content rating** (IARC questionnaire): the category for utility and
productivity apps (*All Other App Types* in the current questionnaire). No violence, sexuality, profanity, controlled
substances, gambling or purchases. Users do not interact with other users or
share their location; the app exchanges content only with the user's own
computer.

**Target audience**: 18 and over. The app is not for children; this keeps it
out of the Families policy.

**Data safety**:

| Question | Answer | Why |
| --- | --- | --- |
| Does the app collect or share required user data? | Yes | ML Kit, below |
| Is all collected data encrypted in transit? | Yes | ML Kit uses HTTPS |
| Can users request deletion? | No | The developer holds no data about users |
| App info and performance → **Diagnostics** | Collected, not shared, not ephemeral, required, purpose **Analytics** | Google's ML Kit, which reads the QR code, sends device, app and performance information to Google |

What the app exchanges with the user's computer is not declared: it is sealed
with the key the phone and that computer agreed on at pairing, so no one else,
the developer included, can read it. Play exempts data that is end-to-end
encrypted that way. The pairing keys and the list of computers never leave the
phone.

The sealed messages pass through irori's relay (`relay.irori-ai.com`, run by
the developer on Cloudflare; [ADR 096](../../docs/decisions/096-remote-control-through-a-relay.md)).
To let the phone in, the app shows the relay a token derived from its key; the
relay compares its hash with the ones the computer listed and keeps nothing the
app sends. It sees the connection's IP address and timing only to carry it.
That is processing in memory to serve the request, which Play does not count as
collection. Read Play's definitions again when filling the form; if a reviewer
counts the token, the answer is **Device or other IDs**, collected, not shared,
required, for **App functionality**.

The ML Kit row follows Google's [ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure),
which lists device information (manufacturer, model, OS), the app's package
name and version, and performance and error metrics for every ML Kit feature,
for diagnostics and usage analytics; the bundled barcode scanner adds a
per-session identifier only for auto-zoom, which the app does not use. Read
the page again when filling the form, and add **Device or other IDs** if it
now lists an identifier for bundled barcode scanning.

**Other declarations**: not a news, health, financial or government app; no
COVID-19 features. The app requests only `CAMERA`, `INTERNET`,
`ACCESS_NETWORK_STATE` and `VIBRATE`, none of which needs a permission
declaration.

**Generative AI.** Play's AI-generated content policy covers apps whose central
feature is chatting with an AI and requires in-app reporting of offensive
output; apps that only show AI content generated elsewhere are outside it. The
app shows conversations of CLI agents that run on the user's computer under the
user's own provider accounts; it generates nothing. If a reviewer treats it as
a chatbot, the answer is that distinction, and the fallback is an in-app way to
report a message.

## 6. Store listing

| Field | Source |
| --- | --- |
| App name (30 characters) | `listing/<locale>/title.txt` |
| Short description (80) | `listing/<locale>/short_description.txt` |
| Full description (4000) | `listing/<locale>/full_description.txt` |
| App icon, 512 × 512, 32-bit PNG | `graphics/icon-512.png` |
| Feature graphic, 1024 × 500, no alpha | `graphics/feature-graphic-<locale>.png` |
| Phone screenshots, 2 to 8 | Taken on a phone with the internal-testing build |

Locales: `ja-JP` (default) and `en-US`. The layout matches fastlane's
`metadata/android`, so an automated upload can read it later;
`tests/store-listing.test.ts` checks the limits and image sizes.

Category **Productivity**; website `https://irori-ai.com/`; a contact email
address of the owner's choice, which Play shows publicly and the privacy policy
points to.

The icon is the app icon's mark on a full square, since Play rounds the corners
itself. The feature graphics set that mark beside the name in Figtree and Noto
Sans JP.

## 7. To production

With a personal account: create a **Closed testing** release with the same
bundle, give at least 12 testers the opt-in link, and keep at least 12 of them
opted in for 14 consecutive days. Then **Apply for production** from the
dashboard and answer Google's questions about the test. With an organization
account, promote the release to **Production** directly.

Each later release: dispatch the workflow, upload the new bundle to the track,
and promote it. The first upload has to be through Play Console; uploading from
the workflow with the Play Developer API and a service account can come after.

## Also required by Google Play

- **Target API**: new apps and updates must target API level 36 (Android 16)
  from 2026-08-31. The app targets 36 (Expo SDK 58).
- **16 KB pages**: updates must support 16 KB memory pages from 2027-02-01.
  Every native library of the 0.1.0 build is aligned to 16 KB
  (`zipalign -c -P 16`, and `readelf` shows `0x4000` for each `LOAD` segment).
- **Android developer verification**: every Android app must be registered
  to a verified developer. A Play Console account that completed identity
  verification is verified, and Play registers the package name of an app
  created in Play Console since March 2026 by itself. The **Android developer
  verification** page in Play Console shows each package name's status; one
  that was not registered automatically is registered there by hand. Play
  set 2026-09-30 as the date by which existing apps had to be registered.
  Apps distributed outside Google Play use the separate Android Developer
  Console instead; this app does not.
