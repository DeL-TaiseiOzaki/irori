---
title: irori のドキュメント
description: ノートを書き、資料をつなぎ、AI と次の仕事を進めるためのガイド。
---

## ここからはじめる

irori は、複数の知識ベース（GitHub のリポジトリ）と、手元やクラウドにある資料を編集し、読むためのデスクトップ IDE です。ノートは手元のフォルダにある普通のファイルとして残ります。

初めて使う方は、[クイックスタート](quickstart.md)から。アプリの準備は[インストール](installation.md)、既存のフォルダを開く方法は[vault とワークスペース](workspaces.md)で紹介しています。

## irori のしくみ

知識ベースのフォルダを **vault** と呼びます。ノートは **Knowledge**、資料は **Contents** として表示されます。AI への指示は **Schema** で、エージェントをオンにしたときだけ表示されます。[3つの層](layers.md)を参照してください。

**vault agent** は任意の機能で、**設定 → エージェント → vault agent** でオンにします。複数の vault をまたぐ仕事は **irori agent** に頼めます。[AI エージェント](agents.md)と[irori mode](irori-mode.md)を参照してください。

## 目的から探す

| やりたいこと                   | ガイド                                                              |
| ------------------------------ | ------------------------------------------------------------------- |
| 最初のノートを書く             | [ノートの編集](notes.md)                                            |
| ノート同士をつなぐ             | [リンクと検索](links.md)                                            |
| ノートに情報を添える           | [プロパティ](properties.md)・[コメント](comments.md)                |
| 毎日の記録を残す               | [今日のノート](daily-notes.md)                                      |
| AI と作業を続ける              | [会話と履歴](conversations.md)・[Schema の設定](schema.md)          |
| 決めた手順を実行する           | [ルーティン](routines.md)                                           |
| 外部ツールや CLI から irori を使う | [外部ツール（irori-cli）](external-tools.md)                        |
| スマートフォンから操作する     | [リモート操作（スマートフォン）](remote-control.md)                 |
| 資料を読む・共有する           | [ファイルの閲覧](files.md)・[同期フォルダ](sync-folders.md)・[Git](git.md) |
| 別のマシンの vault を使う      | [SSH ホストの vault](ssh-hosts.md)                                  |
| 表示を変える・困りごとを調べる | [設定](settings.md)・[トラブルシューティング](troubleshooting.md)   |

このガイドは現在の検証版を対象にしています。配布版の変更は[リリースノート](https://github.com/DeL-TaiseiOzaki/irori/releases)で確認できます。
