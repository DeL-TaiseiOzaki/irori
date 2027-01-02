<div align="center">

<img src="assets/irori-icon.png" alt="" width="128" height="128">

# irori

**IDE for Second Brain**

ノートと、その続きを進める AI エージェントを、ひとつの画面に。

[ダウンロード](https://irori-ai.com/#download) ・ [ドキュメント](https://irori-ai.com/docs/ja/) ・ [リリースノート](https://github.com/DeL-TaiseiOzaki/irori/releases)

**日本語** | [English](README.en.md)

<img src="docs/images/readme/ja-note-and-ai.png" alt="irori の画面。左に vault のファイル、中央にエージェント、右にノートと Sandbox。" width="860">

</div>

- **ノートは手元の Markdown。** 普通のフォルダを vault（知識ベース）として開き、見たまま編集します。履歴は Git に残せます。
- **AI はいつもの CLI。** パソコンに入っている Claude Code・Codex・Antigravity CLI を、vault の中でそのまま動かします。irori のアカウントや API キーは要りません。
- **資料も同じ画面に。** PDF・Office 文書・Web ページ・Google Drive などのフォルダを、ノートの横で開けます。

エージェントが読んだ内容は、その CLI の AI プロバイダーに送られます。

## インストール

Windows 11（x64）は PowerShell で：

```powershell
irm https://irori-ai.com/install.ps1 | iex
```

Mac（Apple Silicon）はターミナルで：

```sh
curl -fsSL https://irori-ai.com/install.sh | sh
```

続きは[クイックスタート](https://irori-ai.com/docs/ja/quickstart/)へ。ブラウザからの入手や Linux については[インストール](https://irori-ai.com/docs/ja/installation/)にあります。

> [!NOTE]
> irori は検証版（preview）で、配布用の署名はまだありません。まずはコピーしたフォルダでお試しください。

## フィードバックと開発

不具合や要望は [Issues](https://github.com/DeL-TaiseiOzaki/irori/issues) へ。ノートの本文や認証情報は載せないでください。

ソースからの実行と検証は[開発ガイド](docs/DEVELOPMENT.md)、コントリビューターの取り決めは [AGENTS.md](AGENTS.md) にあります。

関連：[irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli)（外部ツールからの接続）・[irori-mobile](https://github.com/DeL-TaiseiOzaki/irori-mobile)（Android アプリ）・[irori-template](https://github.com/DeL-TaiseiOzaki/irori-template)（vault のテンプレート）

## ライセンス

[MIT](LICENSE)。依存ライブラリは[それぞれのライセンス](docs/THIRD_PARTY_NOTICES.md)に従います。
