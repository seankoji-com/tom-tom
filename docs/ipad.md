# Tom Tom for iPad

The iPad app wraps the website's production build with [Capacitor](https://capacitorjs.com) 8.7.1. The game runs in a WKWebView, served from `capacitor://localhost` out of the app bundle, so it plays offline and needs no server. Release builds go to TestFlight from GitHub Actions. This follows croo2's release pattern: a tag or manual run, release notes from the tag or the commits since the last release, and a GitHub prerelease for each build.

| Setting | Value |
| --- | --- |
| Bundle ID | `com.seankoji.tomtom` |
| Home-screen name | Tom Tom |
| Devices | iPad only, landscape, full screen |
| Minimum iPadOS | 16.4 |
| Version | `ipad-vX.Y.Z` tag, or `MARKETING_VERSION` in the Xcode project for manual runs |
| Build number | `<workflow run number>.<attempt>`, so it always increases |

## How the app differs from the website

- Touch pads show by default and quality starts on low, as on any touch screen. **Settings → Graphics** changes it.
- Scores, stars, boats and settings stay on that iPad, separate from the website. Deleting the app deletes them.
- Studio and URL options such as `?quality=high` are not available.
- The Credits link opens the website's credits page in Safari.
- Long presses don't select text or show the iOS callout. The status bar and home indicator are hidden. A swipe from any edge needs a second swipe, so steering near the bezel doesn't leave the game.

`src/native-app.ts` holds the web-side changes, which run only when the page is served from `capacitor:`. The native changes are in `ios/App/App/Info.plist` and `SceneDelegate.swift`.

## One-time Apple setup

The repository owner does these steps once. Apple's API cannot create app records.

1. **Agreements.** In App Store Connect, the Account Holder accepts the current agreements. The Free Apps agreement is enough for TestFlight.
2. **Bundle ID.** In Certificates, Identifiers & Profiles, register the App ID `com.seankoji.tomtom` with no extra capabilities.
3. **App record.** In App Store Connect, create a new iOS app with that bundle ID. The App Store name must be unique and must not suggest the TomTom navigation brand, so use something like "Tom Tom Sabot Sailing". The home-screen name stays "Tom Tom".
4. **API key.** Under Users and Access → Integrations → App Store Connect API → Team Keys, create a key with the **Admin** role. Admin lets Xcode create the cloud-managed distribution certificate. Download the `.p8` file, which Apple offers only once.
5. **GitHub settings.** In the `tom-tom` repository, add:

   ```sh
   gh secret set ASC_KEY_ID --body "<key ID>"
   gh secret set ASC_ISSUER_ID --body "<issuer ID>"
   gh secret set ASC_KEY_P8 < AuthKey_<key ID>.p8
   gh variable set APPLE_TEAM_ID --body "<team ID from Membership details>"
   ```

6. **Testers.** In TestFlight, create an internal group, add testers and turn on automatic distribution. Each new build then reaches the group's iPads.

The release workflow checks for all four settings before it builds and names any that are missing.

## Releasing a build

The commit must already be on `main`. To make a numbered release:

```sh
git fetch origin
git tag -a ipad-v1.0.0 origin/main -m "What to test: the new Full river course"
git push origin ipad-v1.0.0
```

The tag's message becomes the release notes. A lightweight tag, or an empty message, lists the commits since the previous `ipad-*` release.

You can also open **Actions → iPad app → Run workflow** on `main`. It builds the version in the Xcode project's `MARKETING_VERSION` (1.0.0). It takes an optional **what_to_test** note and makes an `ipad-run-<number>-<sha>` prerelease unless you untick **create_release**. TestFlight accepts more builds of the same version until that version is approved for the App Store.

[`.github/workflows/ipad.yml`](../.github/workflows/ipad.yml) runs three jobs:

1. **Plan release** checks the settings and that the commit is on `main`, picks the version and build number, and writes the release notes.
2. **Build and upload to TestFlight** runs on a GitHub-hosted `macos-26` runner. It builds the game and copies it into the Xcode project. `tools/ios-archive.sh` then archives it for devices without signing. `xcodebuild -exportArchive` signs the archive for App Store distribution through the API key and uploads it (`destination: upload` in `ios/ExportOptions.plist`). No certificate or profile is stored in GitHub. The key is written to the runner's temp folder only for the export step and deleted when that step ends.

   The archive stays unsigned because automatic signing at archive time asks for an iOS App Development profile, and Apple issues those only to teams with a registered device. App Store distribution profiles need no devices. The first signed export creates the team's cloud-managed distribution certificate and an App Store profile for `com.seankoji.tomtom`, which needs an API key with the Admin role.
3. **Publish GitHub prerelease** records the version, build, commit and notes. It attaches no file, because iPads install apps only through TestFlight or the App Store.

Apple usually takes 5 to 30 minutes to process an upload before TestFlight lists it. The workflow does not wait for processing or set TestFlight's "What to Test" text.

GitHub's macOS runners are free for this public repository. Self-hosted runner groups in the organisation refuse public repositories, so the croo2 maclab runner cannot take these jobs.

## Pull requests

A pull request that changes `ios/`, `capacitor.config.json`, the package files, `src/native-app.ts`, `tools/ios-archive.sh` or the workflow runs **Compile for iPad (unsigned)**. It runs the same unsigned device archive as a release. Only the signed export and upload are left untested. The **Game checks** workflow also runs `cap sync ios` and fails if that changes any tracked file under `ios/`. That catches a Capacitor upgrade or config change committed without its generated files.

## Building on a Mac

You need Xcode 26 and Node 24.

```sh
npm ci
npm run ios        # builds the game and copies it into ios/App/App/public
npm run ios:open   # opens the project in Xcode
```

In Xcode, choose your team under **Signing & Capabilities**, pick an iPad simulator or a connected iPad, and press Run. Don't commit the team change; the workflow sets the team from `APPLE_TEAM_ID`. Run `npm run ios` again after any game change.

## Maintenance

- **Capacitor upgrades.** Change all three `@capacitor/*` versions in `package.json` together, run `npm install` and `npm run ios`, then commit `package-lock.json` and `ios/App/CapApp-SPM/Package.swift`.
- **Icon and launch image.** `python3 tools/ios-art.py` redraws both from the favicon's Sabot. Icons must stay opaque.
- **Native settings.** `capacitor.config.json` sets the app ID, name and background colour. `cap sync` copies it into the app, but doesn't change `Info.plist` or the Xcode project.
