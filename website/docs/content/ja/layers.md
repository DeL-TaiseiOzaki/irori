---
title: 3つの層
description: AI への指示、書きためる知識、元になる資料を分けて扱います。
---

## Schema・Knowledge・Contents

| 層        | 役割                               | 例                                                                                |
| --------- | ---------------------------------- | --------------------------------------------------------------------------------- |
| Schema    | AI への指示や設定（任意）          | `AGENTS.md`、スキル、ルール、フック                                               |
| Knowledge | 自分たちが書き、更新していくノート | Markdown、CSV の表                                                                |
| Contents  | ノートの元になる資料               | PDF、Office ファイル、このコンピューターや同期アプリのフォルダ、GitHub リポジトリ |

資料を読み、Knowledge に理解を書きます。Schema は **設定 → エージェント → vault agent** で vault agent をオンにしたときだけ表示されます。

## フォルダとの関係

この3つは表示と役割の区分です。決まったフォルダ名がすべての vault に必須になるわけではありません。既存のノートを開くために移動する必要もありません。

トップレベルの隠しファイルや隠しフォルダ、`AGENTS.md` などは Schema として扱われます。Contents の場所は vault の宣言に従い、それ以外の知識用ファイルが Knowledge に表示されます。

vault の設定の **層** では、Knowledge と Contents のそれぞれについて、画面に出す名前（**表示名**）と **フォルダ** を決めます。Knowledge で **vault のルート** を選ぶと、ノートはリポジトリの直下に `AGENTS.md` と並びます。

## vault が持つ層を選ぶ

すべての vault が資料つきのナレッジベースとは限りません。vault の設定の **層** にある **この vault が持つ層** で、Knowledge と Contents をそれぞれ持つかどうかを選べます。Schema はすべての vault にあり、Knowledge と Contents の少なくとも一方が必要です。

| 層の組み合わせ                | 呼び名    | 例                                             |
| ----------------------------- | --------- | ---------------------------------------------- |
| Schema + Knowledge + Contents | Vault     | 資料つきのナレッジベース（初期状態）           |
| Schema + Knowledge            | Corpus    | ノートやアイデアだけを置く場所                 |
| Schema + Contents             | Container | コードなどの作業用ワークスペース（ノートなし） |

設定やホームには、その組み合わせの呼び名が出ます。種類を問わずまとめて指すときは vault と呼びます。アイコンは八角形で、下の 3 つの点が左から Schema・Knowledge・Contents を表し、持っている層の点が塗られます。

外した層は表示されず、新しいノートや接続を受け付けず、vault agent にも伝えられません。ファイルは動かず、選び直すと元の状態に戻ります。Contents を外す前に、その vault のフォルダとリポジトリの接続を解除してください。

Schema と Contents のフォルダ以外にある、vault 自身のファイルは、Knowledge がある vault では Knowledge に、ない vault では Contents に並びます。そのため、コードのリポジトリはそのまま Container になります。Contents に並んだファイルは、開く・保存・作成・名前の変更・移動・削除ができ、vault の Git の履歴にも残ります。外のフォルダやリポジトリは、これまでどおり Contents のフォルダに接続します。接続したものは Vault と同じく Contents のいちばん上に並び、vault 自身のファイルはその下に続きます。

両方の層がある vault でも、ノートの横にコードを置けます。Contents の行の **vault 直下のファイルも** をオンにすると、Knowledge はそのフォルダの中だけになります。このとき Knowledge のフォルダは vault のルートではなく、名前のあるフォルダである必要があります。

エージェントは `irori set <vault> --layers schema,contents` と `--own contents` で同じ選択をします。

## 層のフォルダ名を変える

vault の設定の **層** で **フォルダ** に新しい名前を入力し、**変更** を押します。変更前後の名前を確かめて **変更する** を押すと、irori はフォルダを移し、ノートのリンク・コメント・下書き・接続したフォルダを新しい場所に合わせます。リンクを更新できなかったファイルがあれば、その数が表示されます。名前は vault の `.irori/scope.json` に入るので、その vault を開く人には同じ名前で表示されます。別のコンピューターでの変更を Pull すると、すぐに反映されます。

おすすめの構成は[irori-template](https://github.com/DeL-TaiseiOzaki/irori-template)を参照できます。新規 vault を作る操作だけで、そのテンプレート全体がコピーされるわけではありません。

## AI が使うもの

vault agent（任意）は、その vault の Schema とノートを使って働きます。接続済みの Contents も、そのフォルダにアクセスできる範囲で利用できます。エージェントが作業中のファイルや結果を置く作業フォルダは、Contents に `work` として表示されます（[AI エージェント](agents.md)を参照）。

別の vault も使う依頼は[irori agent](irori-mode.md)に渡します。具体的な設定は[Schema の設定](schema.md)、資料の接続は[同期フォルダ](sync-folders.md)と[Contents の GitHub リポジトリ](git.md#section-8)を参照してください。
