<div align="center">

<img src="assets/irori-icon.png" alt="" width="128" height="128">

# irori

**IDE for Second Brain**

Your notes, and the AI agents that carry them forward, in one window.

[Download](https://irori-ai.com/#download) · [Documentation](https://irori-ai.com/docs/en/) · [Release notes](https://github.com/DeL-TaiseiOzaki/irori/releases)

[日本語](README.md) | **English**

<img src="docs/images/readme/en-note-and-ai.png" alt="irori with a vault's files on the left, an agent in the middle, and a note above the Sandbox on the right." width="860">

</div>

- **Your notes are local Markdown.** Open an ordinary folder as a vault (a knowledge base) and edit it as it reads. Git can keep the history.
- **Your agents are the CLIs you already use.** Claude Code, Codex and the Antigravity CLI run inside the vault as installed on your computer. irori needs no account or API key of its own.
- **Your materials sit beside them.** Open PDFs, Office files, web pages and folders from Google Drive and others next to the note.

What an agent reads is sent to that CLI's AI provider.

## Install

Windows 11 (x64), in PowerShell:

```powershell
irm https://irori-ai.com/install.ps1 | iex
```

Mac (Apple silicon), in Terminal:

```sh
curl -fsSL https://irori-ai.com/install.sh | sh
```

Then follow the [quickstart](https://irori-ai.com/docs/en/quickstart/). [Installation](https://irori-ai.com/docs/en/installation/) covers browser downloads and Linux.

> [!NOTE]
> irori is a preview without a distribution signature. Try it on a copy of your folder first.

## Feedback and development

Report problems and ideas in [Issues](https://github.com/DeL-TaiseiOzaki/irori/issues). Leave out note contents and credentials.

The [development guide](docs/DEVELOPMENT.md) covers running from source and verification; [AGENTS.md](AGENTS.md) is the contributor contract.

Related: [irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli) (connect external tools) · [irori-mobile](https://github.com/DeL-TaiseiOzaki/irori-mobile) (Android app) · [irori-template](https://github.com/DeL-TaiseiOzaki/irori-template) (a vault template)

## License

[MIT](LICENSE). Dependencies keep [their own licenses](docs/THIRD_PARTY_NOTICES.md).
