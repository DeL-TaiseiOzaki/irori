#!/bin/sh
# Installs irori on an Apple silicon Mac:
#   curl -fsSL https://irori-ai.com/install.sh | sh
# The website build (website/install.ts) fills in the published release this names. The disk
# image is the one the download page offers, and is used only if its SHA-256 matches.
set -eu

version='@VERSION@'
size='@SIZE@'
url='@URL@'
sha256='@SHA256@'

work=
stage=
app=

fail() {
  printf 'irori: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [ -n "$work" ]; then
    if [ -d "$work/mount" ]; then hdiutil detach "$work/mount" -force -quiet 2>/dev/null || :; fi
    rm -rf "$work"
  fi
  if [ -n "$stage" ]; then
    # Interrupted between the two moves below: the installed copy goes back in place.
    if [ -d "$stage/previous.app" ] && [ ! -e "$app" ]; then mv "$stage/previous.app" "$app"; fi
    rm -rf "$stage"
  fi
}

# Everything runs from main, called on the last line, so a download cut short runs nothing.
main() {
  [ "$(uname -s)" = Darwin ] ||
    fail 'This installer is for Mac. On Windows, run in PowerShell: irm https://irori-ai.com/install.ps1 | iex'
  # uname -m says x86_64 in a terminal running under Rosetta; this does not.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] ||
    fail 'irori needs an Apple silicon Mac.'

  applications=/Applications
  if [ ! -w "$applications" ]; then
    applications="$HOME/Applications"
    mkdir -p "$applications"
  fi
  app="$applications/irori.app"
  if pgrep -f "$app/Contents/MacOS/irori" >/dev/null 2>&1; then
    fail 'irori is running. Quit it, then run this command again.'
  fi

  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
  work=$(mktemp -d)

  printf 'Downloading irori %s (%s)\n' "$version" "$size"
  curl -fL --proto '=https' --progress-bar -o "$work/irori.dmg" "$url" ||
    fail 'The download failed. Nothing was installed.'
  printf '%s  %s\n' "$sha256" "$work/irori.dmg" | shasum -a 256 -c - >/dev/null 2>&1 ||
    fail 'The download does not match the published SHA-256. Nothing was installed.'

  mkdir "$work/mount"
  hdiutil attach "$work/irori.dmg" -nobrowse -noautoopen -readonly -quiet -mountpoint "$work/mount" ||
    fail 'Could not open the disk image. Nothing was installed.'
  stage="$applications/.irori-install"
  rm -rf "$stage"
  mkdir "$stage"
  # ditto keeps the links and extended attributes the signature covers.
  ditto "$work/mount/irori.app" "$stage/irori.app" ||
    fail 'Could not copy irori out of the disk image. Nothing was installed.'
  codesign --verify --deep --strict "$stage/irori.app" ||
    fail 'The app did not pass verification. Nothing was installed.'

  if [ -e "$app" ]; then
    mv "$app" "$stage/previous.app" ||
      fail "Could not replace $app. Update irori from its own window instead."
  fi
  mv "$stage/irori.app" "$app" || fail "Could not write $app."

  printf 'Installed irori %s in %s\n' "$version" "$applications"
  open "$app" || fail "Installed, but could not open it. Open $app yourself."
}

main "$@"
