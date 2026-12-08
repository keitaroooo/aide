# Aide

**暮らしのアシスタント**（Aide = 補佐・助手）。普段のタスク管理は Aide と Muse。

この README が MVP の仕様正本。以前の設計は [aide-design.md](aide-design.md)。実装は `api/` · `web/` を参照。

---

## 1. 原則

- **普段のタスク管理は Aide と Muse** — 入力は Aide / Muse が主でタスク一覧を更新。Slack（メモは一方通行）も入口。**Google カレンダー**（予定は当面こちら。うまくいけば Aide）と **Google Maps**（行きたい場所・ご飯など。将来の入口）は同型の外部 UI — Aide で足りれば個人用途は薄くし、残すなら共有用。着手タスクの対話はボード（PC の Aide）。`/tasks/:id/board`（`web/src/lib/principle.ts`）
- **ボード履歴の正本はリポのファイル** — ローカル dev では `tasks/<stem>.board.jsonl`（`tasks/*.md` の隣）。タスク内容・ボード履歴の正本は D1 ではなく keitaro-yamaguchi の `task-list` / `tasks` / `knowledge`
- **いま何をすべきか** — 画面は読み取り専用。一旦の入力は Slack と Google カレンダーのみ。勝手な優先順位は付けない
- **単体で動く** — 未連携でも一覧は見られる。**いまの入力は Slack と Google カレンダーのみ。画面は読み取り専用。** 取込はローカルの CLI（OAuth トークンを D1 に置かない）。将来はアプリで連携してセットアップできればよい
- **頭脳・記憶は選べる** — LLM もタスクデータもクラウド / ローカルを選択可（個人段階の「話す」は Cursor でよい）

---

## 2. ホームの見え方

ホームは **In Progress / TODO / WANT / SCHEDULE**。label（GitHub 相当）で絞る。Google カレンダーから完全移行できたら SCHEDULE を2番目（TODO / SCHEDULE / WANT）にする。

Google カレンダー · Google Maps は上記と同じ位置づけ（外部 UI）。予定は当面カレンダー、Maps は将来入口（MCP 未接続でもその前提）。ホームに Maps 用の列は置かない。

**運用はローカルのみ** — `cd web && KEITARO_YAMAGUCHI=…/keitaro-yamaguchi npm run dev`（`http://127.0.0.1:5180`）。タスク一覧の正本は keitaro-yamaguchi の md（`home_from_md_for_aide.py` · `GET`/`POST /__local/home`）。各行の右の完了チェックは `task-list.md` を `[x]` に、`tasks/*.md` を `status: done` にする。**本番（`https://aide-1ll.pages.dev` · `aide-api…workers.dev`）は公開停止。日常作業では使わない。** D1 への import / 双方向 sync も行わない（`api/` はローカル Worker 試験用のまま残す）。

| UI | 中身 | 保存 |
|----|------|------|
| **In Progress** | 着手中（`tasks/*.md` · Projects の In progress） | notes の `kind=task` または `status=In progress` |
| **TODO** | やること（未仕分け含む） | `horizon`: inbox / soon / should |
| **WANT** | いつか・欲しい | `horizon`: someday |
| **SCHEDULE** | 時刻付き予定 | `events`（カレンダー） |

| 軸 | 役割 |
|----|------|
| **label / domain** | `assets` · `engineering` · `health` · `self` · `trip` · `career` · `works`。複数選択。未選択はすべて |
| **並び** | task-list と aide の順が優先度。期限がある行はその日付が先 |

DB の `horizon` は内部キー。画面では TODO / WANT に畳む。「来週でいい」などと言うと `horizon` / `due_at` を更新する。

---

## 3. システム構成

### 3.1 全体

```mermaid
flowchart TB
  subgraph clients [Client]
    pwa["PWA web/\nReact + Service Worker"]
  end

  subgraph pc [User_PC_optional]
    bonsai["Local LLM\nBonsai 等"]
    localDb["Local memory\nIndexedDB or SQLite"]
  end

  subgraph edge [Cloudflare]
    pages["Pages\n静的配信"]
    workers["Workers api/\nREST + Cron"]
    d1["D1\ncloud memory"]
    ai["Workers AI\n任意"]
  end

  subgraph external [External]
    openai["OpenAI 互換 API\n任意"]
    pushSvc["Push Service\nFCM / Mozilla 等"]
  end

  subgraph pc_cli [User_PC_CLI]
    cli["CLI import\ngh / google-workspace-mcp"]
  end

  pwa --> pages
  pwa -->|"storage=cloud"| workers
  pwa -->|"storage=local"| localDb
  pwa -.->|"llm=local"| bonsai
  workers --> d1
  workers -.-> ai
  workers -.-> openai
  workers --> pushSvc
  pushSvc -->|"Web Push"| pwa
  cli -->|"POST /api/import/*"| workers
```

| 層 | 技術 | 役割 |
|----|------|------|
| FE | Cloudflare Pages（Vite + React PWA） | UI・Web Push・（任意）ローカル LLM / ローカル記憶 |
| BE | Cloudflare Workers | クラウド記憶時の API・CLI 取込受け口・Cron |
| DB（cloud） | D1 | `storage_mode=cloud` の正本 |
| DB（local） | IndexedDB（PWA）または PC 上 SQLite | `storage_mode=local` の正本 |
| 定期 | Workers Cron または OS / SW ローカル通知 | ダイジェスト |
| LLM | Bonsai 等 / Workers AI / OpenAI / ヒューリスティック | 意図解釈。tool は選択中の記憶層へ |

### 3.2 頭脳と記憶

推論（頭脳）とタスク（記憶）は **それぞれ独立** に選べる。

| | `storage=local` | `storage=cloud`（D1） |
|--|-----------------|----------------------|
| **`llm=local`** | PC 完結。オフライン可 | 会話はローカル、タスクはクラウド |
| **`llm=cloud`** | 発話が外に出るので非推奨 | スマホ・外出先向け（現行 MVP） |
| **`llm=heuristic`** | オフライン最低限 | LLM なしでもクラウド記憶は使える |

ローカル記憶の優先: **IndexedDB / OPFS** → PC サイドカー SQLite（任意）→ クラウド D1。

| 設定 | 例 |
|------|-----|
| `storage_mode` | `local` \| `cloud` |
| `llm_mode` | `auto` \| `local` \| `cloud` \| `heuristic` |
| `local_llm_base_url` | `http://127.0.0.1:8081/v1` |

`auto`: ローカル疎通 → cloud → heuristic。local ↔ cloud 同期は任意・後回し（どちらか一方が正本）。

### 3.3 リポジトリ

```
aide/
  api/          Workers + D1
    migrations/ D1 スキーマ
    src/
      auth/     セッション · Access / 開発ログイン
      secretary/ アシスタント（クラウド LLM / heuristic）
      import/   md-lists（CLI 用）
      push/     Web Push · ダイジェスト
      routes/   タスク · ボード
  web/          PWA フロント
    src/pages/  メイン · ログイン
    src/lib/    （予定）localSecretary — Bonsai 呼び出し
```

---

## 4. データモデル

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ tasks : owns
  users ||--o{ events : owns
  users ||--o{ chat_messages : has
  users ||--o{ push_subscriptions : has

  users {
    text id PK
    text email
    text name
    text digest_time
    text timezone
  }
  tasks {
    text id PK
    text user_id FK
    text title
    text horizon
    text due_at
    text status
    text source
    text source_ref
  }
  events {
    text id PK
    text user_id FK
    text title
    text start_at
    text source_ref
  }
```

| エンティティ | 要点 |
|-------------|------|
| `tasks` | `horizon` · `domain`（label）· `source` / `source_ref` で冪等インポート |
| `events` | Calendar 取込（CLI）。ホームの SCHEDULE。任意でタスク化 |
| `oauth_tokens` | スキーマ残存・未使用。D1 に OAuth を置かない。既存行は消してよい |
| `push_subscriptions` | endpoint 一意。Cron から送信 |
| `chat_messages` | アシスタントの直近履歴 |

正本スキーマ: [`api/migrations/0001_init.sql`](api/migrations/0001_init.sql)

---

## 5. シーケンス

### 5.1 認証

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web
  participant A as Workers
  participant D as D1

  alt Dev login
    U->>W: 開発ログイン
    W->>A: POST /api/auth/dev-login
    A->>D: users + sessions
    A-->>W: Set-Cookie aide_session
  else Access login
    U->>W: Access メール OTP 後「続ける」
    W->>A: POST /api/auth/access-login
    A->>D: users + sessions
    A-->>W: Set-Cookie aide_session
  end
```

Cookie: `aide_session`（HttpOnly · SameSite=Lax）。**アプリ内 Google / GitHub OAuth は廃止**（410）。

### 5.2 アシスタントチャット

```mermaid
sequenceDiagram
  participant U as User
  participant W as Web
  participant A as Workers
  participant L as LLM_or_Heuristic
  participant D as D1

  U->>W: 「宅建はいつかでいい」
  W->>A: POST /api/chat
  A->>D: chat_messages + open tasks
  A->>L: system + history + tools
  L-->>A: tool_calls update_task
  A->>D: UPDATE tasks horizon=someday
  A-->>W: reply + used
  W-->>U: 返答 + ボード反映
```

**ローカル LLM（Bonsai 等）**: 発話は Web → localhost。tool 結果は `storage_mode` 先（IndexedDB または D1）へ PATCH。スマホは 5.2 にフォールバック。

| Tool | 効果 |
|------|------|
| `create_task` | タスク追加 |
| `update_task` | title / horizon / due 更新 |
| `list_by_horizon` | 一覧 |
| `complete_task` | status=done |

### 5.3 インポート · Push

```mermaid
sequenceDiagram
  participant CLI as PC_CLI
  participant A as Workers
  participant D as D1

  CLI->>CLI: gh / google-workspace-mcp で取得
  CLI->>A: POST /api/import/...
  loop each item
    A->>D: source_ref で既存確認 → INSERT or skip
  end
  A-->>CLI: imported / skipped
```

| 取込 | CLI（keitaro-yamaguchi） | API | 結果 |
|------|--------------------------|-----|------|
| Google Tasks | `python3 .agent/scripts/import_google_tasks_to_aide.py --execute` | `POST /api/import/md-lists` | `tasks`（`source=md_list`） |
| Google Calendar | `python3 .agent/scripts/import_google_calendar_to_aide.py --execute` | `POST /api/import/events` | `events`（`source_ref=gcal:…` 冪等 · 今日から7日） |
| GitHub Projects | `python3 .agent/scripts/import_projects_to_aide.py --execute` | `POST /api/import/md-lists` | `tasks`（`source=md_list`） |
| md リスト | `python3 .agent/scripts/import_md_lists_to_aide.py --execute` | `POST /api/import/md-lists` | `tasks` → 既定 `someday`（`source=md_list` 冪等） |

アプリ内 `/api/import/google*` · `github-projects` は **410**（D1 に OAuth を置かない）。

**朝ダイジェスト**: Cron が timezone + `digest_time` 一致ユーザーの `soon` / 期限付き `should` を Web Push 送信。事前に `POST /api/push/subscribe`。

---

## 6. API 一覧（MVP）

| Method | Path | 説明 |
|--------|------|------|
| GET | `/api/health` | ヘルス |
| GET | `/api/auth/me` | ユーザー · feature flags |
| POST | `/api/auth/dev-login` | 開発ログイン |
| POST | `/api/auth/access-login` | Access OTP 後のセッション発行 |
| POST | `/api/auth/logout` | ログアウト |
| GET | `/api/home` | 直近 · やるべき · 今日の予定 |
| GET | `/api/board` | 4 列ボード |
| GET/POST | `/api/tasks` | 一覧 / 作成 |
| PATCH/DELETE | `/api/tasks/:id` | 更新 / 完了 |
| GET | `/api/events` | 取込予定 |
| POST | `/api/events/:id/to-task` | 予定→タスク |
| GET/POST | `/api/chat` | 履歴 / アシスタント |
| PATCH | `/api/settings` | digest_time · timezone |
| POST | `/api/import/md-lists` | md リスト冪等取込（body: `{ items }` · CLI 用） |
| POST | `/api/import/events` | Calendar 冪等取込（body: `{ items: [{ title, source_ref, start_at, end_at }] }` · CLI 用） |
| POST | `/api/push/subscribe` | Push 登録 |
| POST | `/api/push/unsubscribe` | 解除 |
| POST | `/api/push/test` | テスト送信 |

廃止（410）: `/api/auth/google` · `/callback`、`/api/auth/github` · `/callback`、`/api/import/google*` · `github-projects`

---

## 7. 画面

**ホームだけ** — **TODO / WANT / SCHEDULE**＋label フィルタ。ボードは置かない。SCHEDULE を2番目にするのはカレンダー完全移行のあと。

**設定ボタンは置かない。** ダイジェスト · Push · ログアウトの画面はない。

---

## 8. スコープ

**MVP（実装済み）** — 1ページ UI、タスク / メモ / アシスタント、CLI 取込（Google Tasks · GitHub Projects · md リスト。Calendar は未）、Web Push 朝ダイジェスト、クラウド LLM / ヒューリスティック。認証は個人用のみ（本番は Access のメール認証、ローカルは登録メール）

**次** — 登録してユーザーごとのマイページ、アプリでの連携・セットアップ（いまはローカルのみ）、ローカル LLM（Bonsai）・ローカル記憶（IndexedDB）、設定 UI（`storage_mode` / `llm_mode`）、**仲間** 寄りの関係性、Calendar の完全移行後に SCHEDULE を2番目へ、**カレンダー書き戻し**

**v2 以降** — Slack / LINE 通知、双方向同期、local ↔ cloud 同期、ネイティブ / サイドカー SQLite

---

## 9. ローカル開発

```bash
# API
cd api
cp .dev.vars.example .dev.vars
npm install
npm run db:migrate:local
npm run dev                      # http://127.0.0.1:8790

# Web（別ターミナル）
cd web
npm install
npm run dev                      # http://127.0.0.1:5180 → /api を 8790 へプロキシ

**タスクボード（手動）**: `cd api && npm run db:migrate:local` 後、TODO / In Progress の行を開く → 本筋で1通送信すると In Progress に上がる（ボードを開いただけでは上がらない）。UI は本筋キャンバス＋寄り道付箋（what-do-you-mean 参考）。テキスト選択で「本筋で聞く / 寄り道」（<kbd>m</kbd> / <kbd>d</kbd>）。`notes` に `file=…/tasks/….md` があるローカル dev では履歴は隣の `*.board.jsonl`、返答は Vite の `POST /__local/board/chat` 経由で手元の `agent -p --mode ask`（`KEITARO_YAMAGUCHI` の `.agent/scripts/board_chat_via_agent.py`）。経過行は `POST /__local/progress`。`cd web && npx tsx organize.check.ts` で notes 昇格ヘルパを確認。
```

`ALLOW_DEV_LOGIN=true` のローカルは「ローカルで入る」（`POST /api/auth/dev-login`）。

### 取込（CLI · 手元トークン）

keitaro-yamaguchi 側:

- Google Tasks: `python3 .agent/scripts/import_google_tasks_to_aide.py --execute`
- GitHub Projects: `python3 .agent/scripts/import_projects_to_aide.py --execute`
- md リスト: `python3 .agent/scripts/import_md_lists_to_aide.py --execute`
- Google Calendar: `python3 .agent/scripts/import_google_calendar_to_aide.py --execute`（今日から7日 · `POST /api/import/events`）

認証は `gh` / `~/.config/google-workspace-mcp/`（PC のみ）。aide の D1 には載せない。

### 環境変数

| 名 | 用途 |
|----|------|
| `SESSION_SECRET` | セッション署名 |
| `APP_URL` | フロント origin（`http://127.0.0.1:5180`） |
| `ALLOW_DEV_LOGIN` | 開発ログイン |
| `OWNER_EMAIL` | Access を通った人を個人用ユーザーにする |
| `VAPID_*` | Web Push（任意） |
| `OPENAI_API_KEY` · `OPENAI_BASE_URL` | 任意 LLM |

### 本番公開（停止）

Cloudflare Pages `aide` と Worker `aide-api` は **削除済み・再デプロイしない**。過去 URL（`aide-1ll.pages.dev` 等）は応答しない想定。Git の main push で Pages が自動ビルドされないよう、ダッシュボード側の Git 連携も切断済み（Pages プロジェクトごと削除）。

ローカル開発だけ使うときは上記「ローカル開発」のとおり。`api/` + D1 remote への deploy・md→D1 sync・import スクリプトの `--execute` による本番書き込みは **日常運用では行わない**。

`infra/` の Terraform（Access）は必要なら `cd infra/terraform/cloudflare && terraform destroy`（`infra/load_tokens.fish` 後）。履歴は [`infra/README.md`](infra/README.md)。

**認証（ローカル）**: `ALLOW_DEV_LOGIN=true` なら `POST /api/auth/dev-login`。**アプリ内 Google / GitHub OAuth は廃止**（410）。

**取込（ローカル試験のみ）**: PC の CLI は手元トークンで API を叩けるが、本番 Worker は無い。タスク正本は keitaro-yamaguchi の md と `/__local/*`。
