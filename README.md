# discord-to-googlephoto

<img src="assets/discord-icon.png" alt="アプリアイコン" width="128" align="right">

Discordチャンネルに投稿された画像・動画を、自動でGoogle Photosのアルバムにアップロードし、
成功したらメッセージに絵文字リアクションを付けるBotです。

ウォッチ対象チャンネル・連携先アルバム・Googleの認可は、すべて**Discord上のスラッシュコマンド**で管理します。
個人利用（自分のGoogleアカウント1つ・自分のDiscordサーバー1つ）を前提とした構成で、
常時起動プロセスとして動かします（Railway / VPS想定）。

## 動作の流れ

1. ウォッチ対象として登録されたチャンネルの `messageCreate` を購読
2. 添付ファイルのうち `image/jpeg` / `image/png` / `image/webp` / `image/gif` / `video/mp4` / `video/quicktime` / `video/webm` を対象に取得
3. Google Photos Library APIの2ステップ（bytes upload → `mediaItems.batchCreate`）で、そのチャンネルに連携されたアルバムへ追加
4. 全て成功 → ✅ リアクション、1つでも失敗 → ❌ リアクション + エラーログ出力
5. refresh tokenの失効が原因だった場合は、`/auth start` を促すメッセージを返信

## スラッシュコマンド

すべて **Manage Server 権限** を持つメンバーのみ実行でき、応答は実行者にのみ表示されます（ephemeral）。

| コマンド | 説明 |
| --- | --- |
| `/auth start` | Googleアカウントの認可URLを発行する（再認可も同じ） |
| `/auth status` | 現在の認可状態を確認する |
| `/channels list` | ウォッチ中のチャンネルと連携先アルバムを表示する |
| `/channels on [alias]` | 実行したチャンネルのウォッチを開始する。`alias` 省略時はチャンネル名でアルバムを新規作成 |
| `/channels off` | 実行したチャンネルのウォッチを停止する |
| `/albums list` | アルバム一覧（識別子・タイトル・使用チャンネル数）を識別子の昇順で表示する |
| `/albums add <title> [alias]` | アルバムを新規作成してURLを返す |
| `/albums link <id> [alias]` | 作成済みの既存アルバムをGoogle PhotosのアルバムIDで登録する |
| `/albums rename <alias> <new_alias>` | アルバムの識別子を変更する |

`alias` の「識別子」はコマンドで打つためのローカルな別名です（Google側のアルバムIDは長すぎて手入力できないため）。
`/channels on` と `/albums rename` の `alias` オプションはオートコンプリートに対応しているので、候補から選べます。

## 必要環境

- Node.js 20 LTS以上
- 設定を保存する永続ディスク（Railwayのボリューム等）

## セットアップ手順

### 1. Discord側の準備

1. [Discord Developer Portal](https://discord.com/developers/applications) でアプリケーションを作成し、**Bot** を追加してトークンを取得する
2. Botの **Privileged Gateway Intents** で **Message Content Intent** を有効化する
   （コード上で要求するIntents: `Guilds`, `GuildMessages`, `MessageContent`, `GuildMessageReactions`）
3. OAuth2 URL Generatorで **`bot` と `applications.commands` の両方** のスコープを選択し、以下の権限を付けて自分のサーバーへ招待する
   - View Channels（メッセージ閲覧）
   - Read Message History（履歴閲覧）
   - Add Reactions（リアクション追加）
4. (任意) アプリのアイコンを設定する（**General Information** → **APP ICON** に `assets/discord-icon.png` をアップロード → **Save Changes**）

### 2. Google側の準備

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作成する
2. **Photos Library API** を有効化する
3. **OAuth同意画面** を作成する
   - User Type: **External**
   - **テストユーザー** に自分のGoogleアカウントを登録する
   - 公開ステータスが **Testing** の場合、refresh tokenは**7日で失効します**。`/auth start` で再認可すれば復旧しますが、
     頻度が煩わしければ「**本番環境**」に公開すると失効しなくなる場合があります（審査なしでも公開自体は可能で、未確認アプリの警告画面が出ます）
4. **OAuthクライアントID** を作成する（アプリケーションの種類: **ウェブアプリケーション**）
   - **承認済みのリダイレクトURI** に `https://<公開ドメイン>/oauth2/callback` を追加する
   - ローカルで動かす場合は `http://localhost:3000/oauth2/callback` も追加する
   - client_id / client_secret を控える

要求するスコープは以下の2つです（どちらも「このアプリが作成したデータ」しか触れません）。

- `photoslibrary.appendonly` — アップロード / アルバム作成
- `photoslibrary.readonly.appcreateddata` — `/albums list` でのアルバム一覧取得

### 3. プロジェクトのセットアップ

```bash
npm install
cp .env.example .env
```

`.env` にDiscordのBotトークンと、Googleのclient_id / client_secretを記入します。

### 4. 起動

```bash
# 開発時
npm run dev

# 本番
npm run build
npm start

# Docker
docker build -t discord-to-googlephoto .
docker run --env-file .env -e DATA_DIR=/data -v "$(pwd)/data:/data" -p 3000:3000 discord-to-googlephoto
```

起動するとスラッシュコマンドが自動登録され、すぐに使えるようになります。

### 5. Discord上での初期設定

1. `/auth start` を実行し、表示されたURLからGoogleアカウントを認可する
   - 「このアプリはGoogleで確認されていません」と警告が出た場合は「続行」を選択します
2. ウォッチしたいチャンネルで `/channels on` を実行する
   - チャンネル名でアルバムが自動作成され、そのまま連携されます
   - 既存のアルバムに繋ぎたい場合は `/channels on alias:<識別子>` を使います

> **重要**: Google Photos APIの制約上、APIでアイテムを追加できるのは「このアプリ自身が作成したアルバム」のみです。
> Google Photosアプリで手動作成した既存アルバムは使えないため、必ず `/channels on` か `/albums add` で作成してください。

## Railwayへのデプロイ

ビルドはリポジトリの `Dockerfile` で行われます（`railway.json` で指定）。

1. リポジトリを接続してサービスを作成する
2. **Settings → Networking → Generate Domain** で公開ドメインを発行する
   （`PORT` でlistenしているのでドメインが割り当てられます）
3. **ボリュームを作成してサービスにマウントする**（マウントパスは任意、例: `/data`）
4. 環境変数に `DISCORD_BOT_TOKEN` / `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` を設定する
   - `PUBLIC_BASE_URL` と `DATA_DIR` はRailwayが供給する `RAILWAY_PUBLIC_DOMAIN` / `RAILWAY_VOLUME_MOUNT_PATH` から自動導出されるため不要
5. Google Cloud Consoleの承認済みリダイレクトURIに `https://<発行されたドメイン>/oauth2/callback` を追加する
6. **ボリュームの日次バックアップをスケジュールする**（Volume → Backups）

> ボリュームのマウントを忘れると、設定はコンテナのエフェメラルなファイルシステムに書かれ、
> 次のデプロイで消えます。`DATA_DIR` も `RAILWAY_VOLUME_MOUNT_PATH` も無い場合は起動時に失敗するようにしていますが、
> マウントパスの取り違えまでは検知できないため、初回デプロイ後に `/channels list` で設定が残るか確認してください。

## 環境変数一覧

| 変数名 | 必須 | 説明 |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | ✓ | DiscordのBotトークン |
| `GOOGLE_CLIENT_ID` | ✓ | GoogleのOAuthクライアントID |
| `GOOGLE_CLIENT_SECRET` | ✓ | GoogleのOAuthクライアントシークレット |
| `PUBLIC_BASE_URL` | ✓ | OAuthコールバックを受ける公開URL。Railwayでは `RAILWAY_PUBLIC_DOMAIN` から自動導出 |
| `DATA_DIR` | ✓ | 設定の保存先ディレクトリ。Railwayでは `RAILWAY_VOLUME_MOUNT_PATH` から自動導出 |
| `PORT` | | HTTPサーバのポート（デフォルト: `3000`） |
| `DISCORD_SUCCESS_EMOJI` | | 成功時リアクション（デフォルト: ✅） |
| `DISCORD_ERROR_EMOJI` | | 失敗時リアクション（デフォルト: ❌） |
| `LOG_LEVEL` | | `debug` / `info` / `warn` / `error`（デフォルト: `info`） |

## HTTPエンドポイント

| パス | 用途 |
| --- | --- |
| `GET /oauth2/callback` | Google OAuthのリダイレクト先。`state` を検証して認可コードを交換する |
| `GET /healthz` | ヘルスチェック |

`state` はワンタイムかつ10分でTTL切れになり、プロセスのメモリにのみ保持されます。

## エラーハンドリング

- Google APIの一時的なエラー（5xx / 429）は最大2回まで指数バックオフでリトライします
- 認証エラー（401）はリトライせず即座にエラーリアクションになります
- refresh tokenの失効（`invalid_grant`）を検知した場合は、❌ に加えて再認可を促すメッセージを返信します（1時間のクールダウンつき）
- 200MBを超える添付はエラー扱いでスキップし、ログに残します（Google Photos APIのuploadMedia制約）
- イベントハンドラ内の例外はすべて捕捉し、Botのgateway接続は維持されます

## 動画アップロードに関する注意

- 数分程度のスマホ動画でもファイルサイズ次第では**Discord側の添付ファイルサイズ上限**（サーバーのブーストレベルやNitroの有無で数十MB〜数百MB）に先に引っかかり、そもそもDiscordに投稿できないことがあります。上限はサーバー設定を確認してください
- Google Photos側では動画のアップロード後にエンコード処理が走るため、`mediaItems.batchCreate` のレスポンス自体は成功していても、実際にGoogle Photosアプリで再生可能になるまで数秒〜数十秒かかる場合があります
