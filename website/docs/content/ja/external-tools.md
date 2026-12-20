---
title: 外部ツール（irori-cli）
description: 同じコンピューターの irori-cli やローカル MCP クライアントから ファイルの閲覧や Knowledge ノートの編集、エージェントへの依頼ができます。
---

## できること

同じコンピューターで動く [`irori-cli`](https://github.com/DeL-TaiseiOzaki/irori-cli) や、Claude Desktop・ChatGPT などのローカル stdio MCP クライアントを irori に接続できます。

外部ツールは、接続先に選んだローカル vault の情報を取得できます。保存済みファイルへのアクセスと、vault agent への仕事の依頼は、接続ごとに別々に許可できます。

これは同じコンピューター内のローカル接続です。実行するにはこのコンピューターと irori が起動している必要があります。公開リスナー、クラウドリレー、オフライン配送はありません。

## 接続を作る

**設定 → エージェント → 外部ツール** を開き、**接続を作成** を押します。

- **接続の名前**: 仕事の依頼元として irori の画面に表示される名前です（例：`Claude Desktop`）。
- **接続 ID**: `irori-cli --connection <ID>` で指定する名前です（初期値は `default`。標準プロファイルの ChatGPT ローカルプラグイン ZIP を使う場合は `irori-chatgpt` にします）。
- **ワークスペース** と **接続先の vault**: 接続を許可するこの端末のローカル vault を選びます（SSH ホストの vault は選べません）。
- **ファイルへのアクセス** で、外部ツールが直接できる操作を選びます。
  - **vault 情報の取得のみ**（初期値）では、vault の名前・ID・層の情報を取得できます。
  - **ファイルの閲覧** では、ファイルの一覧と保存済みのテキストを読み、Knowledge を検索することもできます。隠しファイルは対象外です。
  - **ファイルの閲覧・Knowledge ノートの編集** では、さらに Knowledge 内の Markdown ノートを作成・更新できます。
- **agent への仕事の依頼を許可** は初期状態でオフです。オンにすると、**仕事を実行する CLI** と **仕事のアクセス**（**標準（CLI の承認に従う）** または **フルアクセス**）を選べます。

設定画面に表示される接続ファイルのパスは認証情報そのものです。vault・同期フォルダ・Git の管理対象には入れないでください。`IRORI_DATA_DIR` でカスタムのデータフォルダを使っている場合は、`irori-cli --connection-file <絶対パス>` でそのファイルを指定します。

## irori-cli とローカル MCP を使う

利用するには **irori 0.3.54 preview 1 以降** と、**Node.js 24.15 以上（24.x）または 26 以上**（Node 25 は対象外）が必要です。

ファイル操作のコマンドには **irori 0.3.56 以降** と **irori-cli 0.3.0 以降** が必要です。

[irori-cli のリリースページ](https://github.com/DeL-TaiseiOzaki/irori-cli/releases) から `.tgz` パッケージを入れて、次のように接続先を確認したり仕事を依頼したりできます。

```sh
irori-cli --connection default info --json
irori-cli --connection default jobs start 'My vault' 'Update the plan.' --request-key plan-1 --json
irori-cli --connection default jobs wait <job-id> --json
irori-cli --connection default jobs cancel <job-id> --json
```

ローカルの stdio MCP クライアントからは、`irori-cli --connection default --mcp` を起動して接続します。

[irori-cli のリリースページ](https://github.com/DeL-TaiseiOzaki/irori-cli/releases) には、Claude Desktop 用の `.mcpb` と ChatGPT ローカルプラグイン用の `.zip` パッケージも用意されています。導入手順は [DESKTOP-PACKAGES.md](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/DESKTOP-PACKAGES.md) を参照してください。なお、各ベンダーのデスクトップアプリ実機での導入・動作確認は引き続き検証中です。

## 仕事の確認・回答・失効

同じ設定画面の **最近の仕事** で、外部ツールからの仕事の依頼元・状態・保持された結果・会話の参照を確認できます。

各仕事は、その vault の通常の専用会話（`External: <接続の名前> · <job prefix>`）として実行されます。CLI が許可や質問を求めたとき、仕事の状態は **回答待ち** になります。承認や回答は irori の会話パネルで行ってください（外部ツール側から承認・回答する API はありません）。

CLI や MCP の呼び出しを途中で止めても、受け付け済みの仕事はバックグラウンドで動き続けます。止めるには `jobs cancel` を使います。irori を終了すると、未完了の仕事は **中断** になり、再起動しても自動では再開しません（完了した結果は確認できます）。

設定画面から接続を **失効** させると、トークンが無効化され、書き出された接続ファイルが削除され、未完了の仕事に停止が要求されます。CLI 側にコピーしたファイルを消しただけでは失効しません。対象 vault や権限を変えたいときは、新しい接続を作成してください。

## アクセスと安全性の範囲

仕事の依頼がオフでも、**ファイルの閲覧・Knowledge ノートの編集** を選ぶと外部ツールが直接ノートを変更できます。vault の情報だけを共有するには、**vault 情報の取得のみ** を選び、仕事の依頼をオフにします。

ワークスペース、接続先の vault、ファイルへのアクセス、使用する CLI、仕事のアクセスと依頼の許可は irori 側で固定されます。呼び出し元から範囲を広げたり、別の接続の仕事に触れたり、既存の会話を再開したりはできません。

接続先の vault の選択は、外部 API から呼び出せる対象を絞るものであり、選んだ CLI のファイル操作やシェル実行を隔離するものではありません。CLI は選んだアクセスモードと、あなたの OS ユーザー権限で動きます（詳しくは [AI エージェント](agents.md#section-3) を参照してください）。

ローカルサービスは `127.0.0.1` にのみ待機し、トークンは URL や画面には出ません。外部ツールの接続はこのコンピューターだけの記録で、[GitHub に保存する環境](settings.md#section-7)には含まれません。

## 詳しい仕様

HTTP ルート・保存形式・上限などの詳しい仕様は [docs/EXTERNAL-TOOLS.md](https://github.com/DeL-TaiseiOzaki/irori/blob/main/docs/EXTERNAL-TOOLS.md) を参照してください。

CLI・MCP の詳細やモバイル／接続済みコンピューターからの連携設計については、[irori-cli](https://github.com/DeL-TaiseiOzaki/irori-cli) および [INTEGRATIONS.md](https://github.com/DeL-TaiseiOzaki/irori-cli/blob/main/docs/INTEGRATIONS.md) を参照してください。
