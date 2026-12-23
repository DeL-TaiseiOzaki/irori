// Serves the one-line installers, /install.sh and /install.ps1, beside the download page.
// Each names the release the page offers, with its SHA-256, so a page and its commands can
// never disagree. A platform with nothing published gets no script.
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import type { Release } from './release';

const scripts = [
  { file: 'install.sh', platform: 'macos-arm64' },
  { file: 'install.ps1', platform: 'windows-x64' },
] as const;

// The values land inside single quotes in a shell script. Nothing a release really carries
// needs a character outside these.
const plain = /^[\w .:/%+-]+$/;

export function installScripts(release: Release): Record<string, string> {
  const written: Record<string, string> = {};
  for (const { file, platform } of scripts) {
    const item = release.downloads[platform];
    if (!release.version || !item) continue;
    const values: Record<string, string> = {
      VERSION: release.version,
      SIZE: item.size,
      URL: item.url,
      SHA256: item.sha256,
    };
    written[file] = readFileSync(new URL(`./install/${file}`, import.meta.url), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/@([A-Z0-9]+)@/g, (_, name: string) => {
        const value = values[name];
        if (!value || !plain.test(value)) throw Error(`${file} cannot carry ${name}: ${value}`);
        return value;
      });
  }
  return written;
}

export function installers(release: Release): Plugin {
  return {
    name: 'irori-installers',
    generateBundle() {
      for (const [fileName, source] of Object.entries(installScripts(release)))
        this.emitFile({ type: 'asset', fileName, source });
    },
  };
}
