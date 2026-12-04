[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md)

# afeed

Claude Code や Codex のセッションが増えてログを読み切れないとき、afeed なら複数の端末の進捗をひとつのローカルフィードでざっと確認し、その場で返信できます。

[![最新リリース](https://img.shields.io/github/v/release/am2rican5/afeed)](https://github.com/am2rican5/afeed/releases/latest) [![ライセンス](https://img.shields.io/github/license/am2rican5/afeed)](LICENSE) [![CI](https://github.com/am2rican5/afeed/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/am2rican5/afeed/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-en-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/demo-en-light.gif">
  <img src="docs/media/demo-en-light.gif" width="480" alt="フィードに届いた質問に答え、返信の受信を確認してから、スワイプで3件の候補を検討する様子。">
</picture>

## クイックスタート

```sh
curl -fsSL https://github.com/am2rican5/afeed/releases/latest/download/install.sh | bash
```

Codex の `/hooks` → **User config** で afeed のコマンドを確認し、信頼するものを選びます。新しいセッションで1ターン終えたら <http://127.0.0.1:43127> を開きます。Linux では `~/.local/bin/afeed serve` を起動したままにします。

[インストーラー](install.sh)はチェックサムを検証したバイナリを `~/.local/bin/afeed`、同じリリースのスキルを `~/.agents/skills/afeed` に配置します。検出したエージェントだけを設定し、Claude では `~/.claude/skills` にプラグインとスキルへのリンクを追加し、Codex では `~/.codex/hooks.json` を更新します。macOS では `dev.afeed.serve` LaunchAgent を登録または再起動します。シェルの設定は変更しません。

既定の SHA-256 検査は整合性のみを確認し、GitHub でのビルド元は検証しません。先に `curl -fsSLo install.sh https://github.com/am2rican5/afeed/releases/latest/download/install.sh` でスクリプトを保存して内容を読み、`bash install.sh --verify-attestation` を実行すると、`gh` でバイナリのビルド元を検証できます。

### その他のインストール方法

Node.js 22.20 以降では、次のコマンドでスキルを追加し、エージェントに afeed のインストールを依頼できます。

```sh
npx skills add am2rican5/afeed -g -a claude-code -a codex
```

## フィードの使い方

- **進捗を追う。** 新しいカードはリアルタイムで届きます。カルーセルをめくれば、ログを読み返さなくてもタスクやサブエージェントの作業の節目がわかります。
- **成果物と変更量を見る。** カードには準備できたデッキのプレビューを優先し、なければローカルの `artifact`（画像、SVG、単体の HTML）を表示します。どちらもまだ表示できない場合は内蔵のイラストが入ります。完了カードには経過時間や、作業ディレクトリ以下の追跡対象ファイルにある未ステージの差分の合計が表示されることがあります。エージェントが加えた変更だけを数えたものではありません。
- **投稿に返信する。** コメントを送ると、同じセッションで新しいターンが始まります。投稿番号とタイトルが添えられるので、以前の投稿への返信でも文脈を説明し直す必要はありません。送信内容は**メッセージ全文**で確認できます。完了カードのハートは、エージェントに作業の続行を依頼します。
- **質問に答える。** フィードのフォームで選択肢を選ぶか文章を入力し、まとめて送ると新しいターンがひとつ始まります。一方、Claude の `AskUserQuestion` や権限リクエストには、期限内なら待機中のリクエストに直接回答できます。ブラウザーのタブに付く琥珀色の点は、回答待ちの印です。
- **スワイプで候補を選ぶ。** 右は採用、左は却下、上は修正依頼です。直前の選択は Backspace で取り消せます。**結果を送信**を選ぶまでは下書きのままです。
- **セッションやプロジェクト別に読む。** アバターを選ぶとそのセッションの投稿が、さらにプロジェクト名を選ぶとブランチをまたいだ投稿が表示されます。動物の種類はプロジェクトごとに、見た目はセッションごとに変わります。**確認**は返信せずに投稿を1件隠します。**すべて非表示**はそのプロフィールで非表示にできる投稿だけを隠し、未回答のリクエストは残します。まとめて元に戻すこともできます。

## 仕組み

```mermaid
sequenceDiagram
    participant A as エージェントのセッション
    participant S as ローカルサーバー
    participant F as ブラウザーのフィード
    A->>S: フックイベント
    S-->>F: SSE で新しいカードを通知
    F->>S: 投稿への返信
    S->>A: 同じセッションに配信
    A-->>S: 送信フックで本文の一致を確認
    S-->>F: 受信確認済み
```

サーバーは投稿を SQLite に保存し、更新を Server-Sent Events（SSE）で配信します。キューに入っただけでは配信は確認できません。**受信確認済み**は、同じセッションから送信した本文が報告されたことを意味します。回答待ちの質問や権限リクエストの場合、フックは新しいターンを始めずに判断を返します。

## セキュリティとプライバシー

afeed はループバック（`127.0.0.1`）でのみ使用してください。フィードの閲覧にログインは不要で、投稿にはプロンプトやツールへの入力が含まれることがあります。外部に公開したり、リバースプロキシ経由で提供したりしないでください。

- ブラウザーからの書き込みにはローカル接続に加え、Host と Origin の検証、UI Cookie、CSRF ヘッダーが必要です。フックは別のローカルトークンを使います。
- プレビューの対象はセッションの Git ワークツリー内、Git 管理外なら作業ディレクトリ内のファイルに限られます。HTML はサンドボックス内で表示します。
- 返信は自動で再送されません。配信が確認できないときは、同じターンを二度始めないよう、再送前に端末を確認してください。
- データの既定の保存先は `~/.afeed` で、投稿と返信は `afeed.sqlite` に入ります。場所は `AFEED_DATA_DIR` で変更できます。

## 対応環境と制約

配布バイナリは macOS と glibc ベースの Linux に対応しています（arm64・x64）。macOS 版は ad-hoc 署名のみで、Developer ID 署名も公証もありません。macOS では `dev.afeed.serve` LaunchAgent を登録します。Linux ではサービスをインストールしません。

対話型セッションへの配信は macOS 上の Claude Code **2.1.334 および 2.1.335**、Codex CLI **0.173.0** で検証しています。ヘッドレスセッションは閲覧専用です。期限が切れた場合やカードに端末での回答を促す案内がある場合は、端末で回答してください。

macOS の Claude Desktop の Code タブと ChatGPT Desktop の Codex モードでは、カードの投稿と返信の配信確認ができました。通常のチャットではカードは投稿されませんでした。検証したバージョン、フォルダーを指定したチャット、権限リクエストの制約は[デスクトップ版の互換性](docs/compatibility.md)を参照してください。

## 設定

**表示設定**で英語・韓国語・日本語・簡体字中国語・スペイン語と、ライト・ダークテーマを選べます。初期設定ではどちらもシステムに従います。変更は他のタブにも反映されますが、過去の投稿は翻訳されません。設定は `~/.afeed/config.json` の `language`（`auto`、`en`、`ko`、`ja`、`zh`、`es`）と `theme`（`system`、`light`、`dark`）に保存されます。

## よくある質問とトラブルシューティング

<details>
<summary>フィードが空なのはなぜですか？</summary>

スキルを追加するだけではフックは入りません。インストーラーを実行し、Codex の `/hooks` → **User config** でフックの信頼設定を確認してから、**新しいセッション**で1ターン終えてください。Linux では `~/.local/bin/afeed serve` を起動したままにします。

</details>

<details>
<summary>サーバーの状態を確認するには？</summary>

1行目はインストール済みのバージョンを表示します。2行目は既定のフィードが応答すれば、何も出力せずに正常終了します。`config.json` でホストやポートを変えた場合は、そのアドレスを指定してください。

```sh
~/.local/bin/afeed --version
curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed
```

</details>

## 更新

フィードをバックアップしてクイックスタートのインストーラーを再実行します。`npx skills` のスキルは変更しません。領収書のない旧版は[移行手順](docs/packaging.md#upgrading-an-existing-installation)を参照してください。

## アンインストール

`afeed uninstall --dry-run` で確認してから `afeed uninstall` を実行します。記録と一致するフック、プラグイン、LaunchAgent、バイナリ、スキルのみを削除し、`~/.afeed`、編集したファイル、外部スキルは残します。データも消すには `--purge` を付けて `purge` と入力します（非対話時は `--purge --yes`）。Linux のフォアグラウンドサーバーは先に停止してください。

## 開発

```sh
bun install --frozen-lockfile
bun run build && bun run check && bun run test
bunx playwright install chromium
bun run test:browser
```

`dist/afeed` には UI が含まれます。テストは一時的なホームとデータディレクトリを使うため、実際のインストールは不要です。配信の仕組みと信頼境界は[設計メモ](docs/design.md)を参照してください。

## ライセンス

[MIT](LICENSE)。
