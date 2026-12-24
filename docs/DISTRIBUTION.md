# Website and desktop distribution

Current release work, priorities and completion gates are tracked in [RELEASE-PLAN](RELEASE-PLAN.md), reviewed against checkpoint `ce7234b` and live GitHub publication state.

The end-user journey is: visit the website, choose a native installer, install irori, open a KB, and complete the selected agent's setup. Building the application from a checkout is a developer workflow, not the intended end-user installation flow.

Forge packaging and an unsigned CI pipeline are now implemented; see [commands, package contents and evidence](PACKAGING.md). The MIT license and Windows 11 x64/MacBook M5 Pro arm64 acceptance devices are confirmed in [ADR 002](decisions/002-release-and-workspace.md). On 2026-09-13 the owner explicitly requested the download website be published so they could try Windows, and on 2026-09-16 they requested that the Mac build be downloadable as well. This authorizes the Windows and Apple silicon Mac testing previews below; it does not declare the full service release complete or waive its remaining requirements.

## Implemented website

`website/` is an independent static entry inside the irori repository. It reuses Vite, TypeScript and Zod, with no new dependencies. Its build emits only public website assets into `dist-website/`. It neither embeds Electron nor exposes the desktop HostAPI. Relative asset URLs support a GitHub Pages project subpath or a custom domain. The download page is in English and dark only; it reuses the app's colour roles (ADR 053: solid paper for its one action, the ember only in the mark) and bundled Geist fonts. Its screenshots in `website/public/screens/` are the actual English UI, taken at 2x with `scripts/ui-screens.ts`'s disposable fixture and converted to WebP. When the UI changes noticeably, retake them the same way.

The same build includes the Japanese-first documentation at `docs/ja/` and its
English edition at `docs/en/`. `docs/` redirects to Japanese. Articles are
rendered to static HTML from paired Markdown sources, with local search and
light/dark themes. The language control keeps the article and section. Both
sites are published together by the existing Pages workflow; this website-only
change does not require a new desktop preview. See [authoring and verification](../website/docs/README.md).

```sh
npm run dev:website
npm run build:website
npm run preview:website
# Actual browser smoke on Linux:
xvfb-run -a npm run test:website
```

The Windows x64 and macOS arm64 slots point to the exact CI-tested installers in the current preview tag. The manifest also carries that release's notes URL, so the page's release-evidence link is published from the same source as the installers instead of a separately edited tag. There is no Intel Mac slot: that architecture is out of scope by [ADR 002](decisions/002-release-and-workspace.md), so the manifest, the page and its browser tests describe two platforms rather than carrying a permanently empty third. The page labels the downloads as carrying no distribution signature, describes the one-time System Settings approval a Mac reader needs, notes that Windows 11 and macOS device acceptance is still awaited, explains the Windows SmartScreen prompt, and links Git setup, support and release evidence. It points a Windows or Mac visitor at their own installer, as a hint only: both downloads always stay on the page, and a Mac's architecture is not visible to it. Browser tests exercise the actual manifest plus isolated unavailable/mixed/available fixtures; they do not download fixture URLs.

## Previews kept in step with main

Assets: [Windows and Mac testing prerelease 0.1.6](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.6-preview.1), recorded in [0.1.6 preview.1 notes](releases/0.1.6-preview.1.md).

On 2026-09-17 the owner asked that `main` and the published preview stay in
sync, and gave standing authorization for agents to publish a preview after an
authorized merge. That covers the GitHub prerelease, the website manifest and
Pages deployment, and the anonymous download check. Signing identities,
notarization, a non-preview release, a new platform and account changes still
need their own authorization.

0.1.6 is the catch-up. `main` had moved 16 commits past the published builds,
including KB-declared skills and the hidden-entry classification, and the
bundled third-party notice had changed. Both installers come from one CI run of
the version change. The application version advanced rather than the preview
number, because the update check never offers a newer preview of the version a
reader already runs.

`release.yml` had never run before this release and was corrected first. It now
checks out main's full history: in a depth-1 checkout, the ancestry check could
not see a tested commit behind main's tip and would have rejected it. It also
titles the release from the notes' first heading.

### How the rule is held

`scripts/release-policy.ts` decides whether a change ships. Code, dependencies,
build and packaging configuration, assets, the licence, the bundled third-party
notice and `app.yml`, which sets the build environment, all count. So does any
path the script does not list: it names what does not ship, such as other docs,
tests, the website and test scripts, and treats everything else as shipping.

- **Pull requests.** The **Keep main and the preview in step** workflow
  (`release-sync.yml`) fails a pull request that changes what ships unless it
  does three things:
  - it advances `package.json` beyond the latest published preview's version;
  - `package-lock.json` carries the same version;
  - it adds `docs/releases/<version>-preview.1.md`, starting with the `# ` title
    the release will carry.

  The notes are prose written before the package exists. `release.yml` appends
  an **Exact package** section when it publishes, listing the source commit, the
  CI run, and each file's size and SHA-256. Do not type digests into the notes.

- **After merge.** The release carries packages a **Verify and package desktop**
  run already tested. `scripts/release-source.ts` accepts two kinds of run:
  - `main`'s own run of the commit;
  - the merged pull request's run, when the test merge it packaged has the same
    tree as the merge commit `main` received. That is usually the case, so a
    release need not wait for `main` to rebuild identical source. If `main` moved
    between that run and the merge, the trees differ and only `main`'s run
    qualifies.

  Either way the source must be a commit on `main` and every package job must
  have passed. `release.yml` also checks each file against its package evidence
  and that the packaged version is the one the tag names.
- **Automatic publishing.** `publish.yml` runs on every push to `main` and after
  each successful `main` run of `app.yml`, pushed or dispatched. It publishes when
  `node scripts/release-policy.ts due` finds a shipped change no preview holds.
  It first tries the pull request's run, otherwise it waits for `main`'s own run.
  It then calls `release.yml`, then `website.yml`, then the drift check.
  GitHub can drop a push: the merge of 0.3.32 started no workflow at all. So
  `publish.yml` also runs every quarter hour and on dispatch, and catches up
  `main`'s head with `node scripts/release-source.ts catch-up`. When the head
  is due and unpublished, it publishes from the pull request's run or `main`'s
  own, waits while `main`'s run is going, and stops on a failed one. When
  nothing ran for the head, it dispatches `app.yml` on `main`; that run
  publishes when it succeeds. A head that cannot be published fails its push
  but not the schedule, which leaves it to the drift check. GitHub runs that
  schedule late as well: its first half hour on `main` started none, and the
  hourly drift check ran 6 to 12 hours apart that day. So an agent that merges
  checks within three minutes that the push started `publish.yml`, and
  dispatches it on `main` if not. It acts
  only while the repository variable `IRORI_AUTO_PUBLISH` is `on`. Those runs
  hold `contents: write` for the release and `pages: write` and `id-token: write`
  for the page, which before held only by hand-dispatched runs. Setting that
  variable is the owner's decision.
- **By hand.** With the variable unset, or to repeat a failed step, dispatch
  `release.yml` with a run id that qualifies (the pull request's or `main`'s),
  `tag=v<version>-preview.1` and `platforms=both`. Then dispatch `website.yml`.
  `dry_run=true` checks the run and stages the files, or builds the page, without
  publishing.
- **The download page's manifest.** `website.yml` writes
  `website/releases.json` from the published preview before building, with
  `website/manifest.ts`. It reads the release's own uploaded installers, so no
  commit has to update the manifest first. The committed file is the default for
  local builds and tests only.
- `main`'s runs of `app.yml` are no longer cancelled by a later push; only a
  pull request's newer push replaces its run. Packaging runs alongside verify
  rather than after it. A release still requires the whole run to succeed.
- **Drift.** The same workflow runs hourly and on demand, and after each
  automatic publication. It fails when `main` has held a change that ships for
  more than 60 minutes without a release. It also fails when the latest preview
  lacks either installer or `SHA256SUMS.txt`, or the download website does not
  offer it. It never publishes anything. GitHub runs the hourly schedule late:
  on 2026-10-11 and 12 it ran three to five hours apart.

The READMEs name no version, size or digest. They point to the download website
and the releases page, so a release does not leave them behind.

The owner's authorization above still covers the steps after a merge: download
the published files anonymously, check them against `SHA256SUMS.txt`, and report
the result to the owner. The release itself is the record of a publication; no
commit writes it back ([STATUS](STATUS.md)). Neither the automatic nor the hand path signs, notarizes or makes a
non-preview release.

## In-app updates

From 0.1.29 an installed irori finds a newer preview by itself and applies it
with **更新して再起動**; [UPDATES](UPDATES.md) and [ADR 010](decisions/010-in-app-updates.md)
describe it. Publishing therefore carries one more file. `release.yml` attaches
Squirrel's full package, `irori-<version>-full.nupkg`, from the same Windows
package job as the Setup.exe, checks it against that job's evidence and lists it
in `SHA256SUMS.txt`. Squirrel's `RELEASES` file and the engineering zip are still
not published. The drift check requires the package for 0.1.29 and later. The
Mac applies the disk image already published. The steps after merge are
unchanged.

An installation older than 0.1.29 cannot update itself; its next version has to
be installed once from the website.

## Installing without a security prompt

On 2026-12-24 the owner asked that installing irori on Windows and Mac no longer
meet a security prompt. Two things raise it: the package has no distribution
signature, and a browser marks what it downloads (`Zone.Identifier` on Windows,
`com.apple.quarantine` on the Mac). SmartScreen and Gatekeeper act on marked files.

**Now: install commands.** The download page, the guide and the READMEs offer:

```sh
irm https://irori-ai.com/install.ps1 | iex       # Windows, in PowerShell
curl -fsSL https://irori-ai.com/install.sh | sh  # Mac, in Terminal
```

Neither `irm` nor `curl` adds the mark, as with in-app updates. `website/install.ts`
writes both scripts into every website build from `website/releases.json`, so
they name the release the page offers and the SHA-256 GitHub lists for it, and
install nothing that does not match. They refuse to run over an open irori and,
on the Mac, keep the installed copy when anything fails. They remove no mark and
change no system setting. **Try the install commands** (`install-commands.yml`)
runs both on real Windows and Mac runners against the published preview. Windows
Smart App Control checks unmarked files too and can still block an unsigned irori.

**Still prompting: the browser download.** What would end it, as checked on
2026-12-24:

| Platform | Route | Effect | Needs from the owner |
| --- | --- | --- | --- |
| Mac | Developer ID and notarization | The block goes; macOS still asks once whether to open an app from the internet | [Apple Developer Program](https://developer.apple.com/jp/support/enrollment/), USD 99 a year, open to an individual |
| Windows | Microsoft Store, as MSIX. Ruled out by the owner on 2026-12-24 | [No SmartScreen prompt](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options); the Store signs it | A free developer account. irori needs an MSIX package, updates through the Store, and a check that CLIs it starts still reach the real `AppData` |
| Windows | A code signing certificate, OV or EV | Names the publisher, but [SmartScreen still warns](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) until reputation builds: "several weeks and hundreds of clean installs" | An annual certificate. For an individual, [Certum's open source one](https://shop.certum.eu/open-source-code-signing-on-simplysign.html) is EUR 49, and [SSL.com's](https://www.ssl.com/products/software-integrity/code-signing/iv/) USD 129 plus its cloud signing |
| Windows | Azure Artifact Signing | As a certificate | [Organizations in Japan qualify; individuals there do not](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) |
| Windows | SignPath Foundation, free for open source | As a certificate | Its [terms](https://signpath.org/terms) exclude proprietary components, and irori ships the Claude Agent SDK, which is not open source |

Developer ID signing also has to restore the hardened runtime
([PACKAGING](PACKAGING.md)), and gives the Mac one identity across versions.

## Owner-authorized Mac testing preview

Assets: [Mac and Windows testing prerelease 0.1.5](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.5-preview.2), recorded in [0.1.5 preview.2 notes](releases/0.1.5-preview.2.md).

Every earlier Mac package was unopenable after a browser download. Forge sealed
nothing, so Gatekeeper judged the bundle damaged and offered the reader no way to
continue; see [packaging](PACKAGING.md). The published disk image is now ad-hoc
signed, and both the built bundle and the copy inside the image are verified in
the Mac package job before it launches them. That converts the refusal into the
ordinary unverified-developer dialog, which the reader clears once through System
Settings. It is not a Developer ID signature and carries no notarization ticket,
so that approval step is required and is documented on the page and in the notes.

This preview is Apple silicon only, matching the MacBook M5 Pro acceptance device
in [ADR 002](decisions/002-release-and-workspace.md). Intel Macs are not a
target and the manifest no longer has a slot for them. Installation, the approval step, Japanese input, native CLI accounts,
Git operations and Google mounts on a real Mac remain the owner's device trial.
The application behaviour is the already published 0.1.5; no Windows reinstall is
required.

## Owner-authorized Windows testing preview

Public entry: [irori download website](https://del-taiseiozaki.github.io/irori/). Assets: [Windows testing prerelease 0.1.5](https://github.com/DeL-TaiseiOzaki/irori/releases/tag/v0.1.5-preview.1). [CHECKPOINT](CHECKPOINT.md) records deployed revisions and anonymous browser download/hash checks.

The current published preview is recorded in [0.1.5 preview notes](releases/0.1.5-preview.1.md): application commit `278f5a407e270752057dbe4a10574a9450644934`, native CI run `34853768104`, and the renamed but unmodified EXE of 318,439,424 bytes with SHA-256 `847985f585977d596fb20605caa480c1b88b4dbb98745f8a96bf34e4d9a63491`. Each preview attaches only that EXE, its SHA-256 file and package evidence; internal Squirrel feed files and local user/test data are not published.

The original authorization below described the first published preview. [Preview notes](releases/0.1.2-preview.1.md) identify application commit `b51a54b1f9fb36423edf56ed6a1bec961839e165`, successful native CI run `34761095540`, the exact EXE size/hash and outstanding checks. App version `0.1.2` includes the native terminal, bundled rclone and owner-supplied distributor Google configuration. The EXE is renamed to `irori-0.1.2-windows-x64-Setup.exe` without changing its bytes: 316,222,976 bytes, SHA-256 `b3cb5c71cb8311ad9043ad79e31632254ab8169d0b1e7de1412d41979f5012bd`. Only that EXE, its SHA-256 file and package evidence are attached to the prerelease; internal Squirrel feed files and local user/test data are not published. See [CHECKPOINT](CHECKPOINT.md) for current and historical delivery evidence. Real Google consent/refresh/mounts remain unverified.

The exception is limited to the tested preview channels for the owner's trial, including the requested terminal/rclone and Google configuration follow-ups. The owner registered the Google project/client and repository settings; the agent verified metadata and used those settings for the authorized rebuild. The Mac channel above was authorized separately on 2026-09-16 and is likewise limited to the tested Apple silicon preview. Neither authorizes inference, unrelated external account/project changes, Intel Mac publication or signing identities. All normal general-release gates below still apply. Installation, IME, native CLI accounts and actual GitHub synchronization on Windows 11 await the owner's device trial.

## Publish the page

`.github/workflows/website.yml` is a manually triggered GitHub Pages workflow. Once the website source is committed and pushed to the irori repository, enable **Settings → Pages → Build and deployment → GitHub Actions**, then run **Publish download website** from Actions. That uploads only `dist-website`, not the application, KBs or local test logs. Repository visibility and the account's Pages entitlement must support the intended public audience. The publication outcome and deployed commit/run are recorded in [CHECKPOINT](CHECKPOINT.md).

Use the URL returned by the deployment. A custom domain can be added later. Neither owning a domain nor operating an application server is necessary for this static page. See [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## General-release installers

For the general-release channel, host the actual signed binaries as release assets, for example on [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases). Source archives generated by GitHub are not native installers. Ensure the release assets are downloadable by the website's intended audience.

Update `website/releases.json` with a real version and the exact HTTPS asset URL and size for each verified platform. Leave unready platforms `null`. A non-null entry enables that platform's download link; no runtime GitHub API request or access token is needed. Keep URLs pinned to a specific release rather than inventing a "latest" filename. Website builds validate the release manifest. Changing it requires rebuilding and publishing the page. Test each published link from a signed-out browser before announcing availability.

Before promoting a platform to general release, complete:

- Packaging that includes the host bundles and required runtime dependencies.
- Windows signing and macOS signing/notarization for the intended channel.
- Native installation, launch, Japanese IME, file paths and real CLI execution tests on the advertised architecture.
- First-run agent detection, install/login guidance and error recovery. The current development app still requires users to install and sign in to the native CLI separately.
- Distribution license selection and third-party notices.

The owner authorized this preview publication explicitly. Signing identities, developer/provider accounts and additional release channels still require their own setup and acceptance. In-app updates are described above and trust the same HTTPS download and `SHA256SUMS.txt` as the website. Website design and hosting do not commit the application to Electron; its provisional host assessment remains in ADR 001.
