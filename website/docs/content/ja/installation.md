---
title: インストール
description: Windows または Mac に irori を入れ、使う道具を準備します。
---

## 対応するパソコン

| OS                   | 配布ファイル            |
| -------------------- | ----------------------- |
| Windows 11・x64      | `.exe` インストーラー   |
| macOS・Apple Silicon | `.dmg` ディスクイメージ |

Windows ARM と Intel Mac の配布版はありません。Linux では[ソースから実行](https://github.com/DeL-TaiseiOzaki/irori/blob/main/docs/DEVELOPMENT.md)できます。

## Windows に入れる

PowerShell で次の1行を実行します。警告は出ず、インストールが終わると irori が開きます。

```powershell
irm https://irori-ai.com/install.ps1 | iex
```

ブラウザから入れることもできます。

1. [ダウンロードサイト](https://irori-ai.com/#download)で Windows 版を入手します。
2. `.exe` を開き、インストールを進めます。
3. スタートメニューから irori を開きます。

現在の検証版は未署名のため、ブラウザから入れると SmartScreen が表示されることがあります。その場合は、配布元を確認して **詳細情報 → 実行** を選びます。Windows の**スマート アプリ コントロール**がオンのパソコンでは、どちらの方法でも止められることがあります。

## Mac に入れる

ターミナルで次の1行を実行します。警告は出ず、Applications に入った irori が開きます。

```sh
curl -fsSL https://irori-ai.com/install.sh | sh
```

ブラウザから入れることもできます。

1. [ダウンロードサイト](https://irori-ai.com/#download)で Apple Silicon 版を入手します。
2. `.dmg` を開き、irori を **Applications** に移します。
3. Applications から irori を開きます。

初回の起動が止められた場合は、**システム設定 → プライバシーとセキュリティ → このまま開く** を選びます。

どちらのコマンドも、ダウンロードサイトと同じファイルを取得し、公開時の SHA-256 と一致したときだけインストールします。

## Git と AI を準備する

履歴と GitHub との同期には [Git](https://git-scm.com/downloads) を使います。Git がなくても vault の作成・登録とノートの編集はでき、あとから Git を入れれば、vault の **変更** の **Git を始める** で履歴を始められます。GitHub からの取得・vault の公開・環境の保存には Git が必要です。vault を GitHub に公開したり、環境を GitHub に保存したりする場合は、[GitHub CLI](https://cli.github.com/) `gh` も入れます。ログインは irori の **設定 → アカウント** の **GitHub にログイン** でも、ターミナルの `gh auth login` でもできます。AI は Claude Code・Codex・Antigravity CLI に対応しています。使う CLI を先にインストールし（ターミナルでも、**設定 → エージェント → 共通 → この端末の CLI** でもできます）、ターミナルでその CLI の認証を済ませます。irori 専用のアカウントや API キーは必要ありません。

インストールしたアプリは起動後と約1時間ごとに新しい版を確認します。この端末で手動の確認だけにするには、**設定 → 更新 → 更新を自動で確認** をオフにします。ホームや **設定 → 更新** の **更新を確認** はいつでも使えます。新しい版が見つかったら **更新して再起動** でインストールできます。

## 最初の起動

初回は英語でセットアップガイドが開きます。最初の **Language** で **日本語** を選び、次に **Git** を使うかどうかを選びます。Git を使う場合は **準備** を済ませてから、vault を追加します。言語はあとから **設定 → 言語とテーマ** でも変えられます。

別のコンピューターで[環境を GitHub に保存](settings.md#section-7)していれば、ガイドで **あとで設定する** を選びます。そのあとに出る画面の **GitHub から環境を復元** を押し、必要に応じて `gh` でログインします。vault・ワークスペース・設定をまとめて取り込めます。

次は[クイックスタート](quickstart.md)へ進んでください。
