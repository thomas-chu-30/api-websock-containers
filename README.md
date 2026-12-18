# NestJS API 與 WebSocket 雙容器範例

同一份 TypeScript 專案包含兩個可獨立建置、執行與部署的 NestJS 服務，資料全部使用記憶體 mock，不需資料庫或 Redis。

> 此專案是示範，不包含登入、授權、持久化或跨服務資料同步。WebSocket 使用 **Socket.IO 協定**，不是原生 `WebSocket` 客戶端可直接連線的 raw WebSocket。

## 專案結構

```text
apps/api/src/main.ts          REST API 與健康檢查
apps/websocket/src/main.ts    Socket.IO gateway 與健康檢查
libs/shared/src/index.ts     共用 DTO、型別與 mock 初始資料
tests/integration.test.cjs    真實服務整合測試
Dockerfile                   以 ADAPTER 選擇單一服務，產出獨立 image
scripts/start-container.cjs  容器入口（同一個 Node 程序）
docker-compose.yml           本機從原始碼建置兩個服務
docker-compose.deploy.yml    部署既有 image，完全沒有 build
.github/workflows/release.yml  tag-only matrix image pipeline
```

## 本機執行

建議 Node.js 24 LTS、npm。專案內沒有必要的秘密金鑰。

```bash
npm ci
npm run build
npm run start:api
# 另一個終端
npm run start:websocket
```

- API：`http://localhost:3000`
- Socket.IO：`http://localhost:3001`
- 健康檢查：兩個服務各自提供 `GET /health`

直接執行 Node 時，可用 `PORT=4000 npm run start:api` 覆寫監聽埠。

## Docker Compose

需要 Docker Engine / Docker Desktop 與 Compose plugin。

```bash
cp .env.example .env
docker compose up --build -d
docker compose ps
curl http://localhost:3000/health
curl http://localhost:3001/health
docker compose down
```

Compose 僅包含 `api`、`websocket` 兩個服務，共用 Dockerfile，分別傳入 `ADAPTER=api` 與 `ADAPTER=websocket`。容器以非 root 帳號執行，各自有健康檢查，對主機的發布埠預設只綁定 `127.0.0.1`。

也可以手動建置單一 image：

```bash
docker build --build-arg ADAPTER=api --build-arg GIT_VERSION=dev -t local/api:dev .
docker build --build-arg ADAPTER=websocket --build-arg GIT_VERSION=dev -t local/websocket:dev .
```

`ADAPTER` 必填，僅接受 `api` 或 `websocket`。builder 只執行對應的 `npm run build:api` 或 `npm run build:websocket`，runtime 只複製選定服務的編譯輸出與 production dependencies；兩個 image 仍共用根目錄依賴清單，不是完全拆分套件依賴。版本與 commit 寫入 OCI image labels，不會改變 API 回傳格式。

## CI：只有版本 tag 才建置 image

此 repo 位於 GitHub，因此採用 **GitHub Actions + GHCR**，而非 GitLab CI / AWS ECR。沒有新增 seed、SQS、migration 或 AWS 資源。

| 觸發 | 行為 |
| --- | --- |
| PR / 一般分支 push，含 `main`、`develop` | 安裝依賴、編譯、整合測試、Compose 設定檢查；**不建 image** |
| push `v*` tag | 先跑測試，再用 `adapter: [api, websocket]` matrix 並行建置 |

版本 tag 需符合 `v1.2.3` 或 `v1.2.3-rc.1` 形式（不支援帶 `+` 的版本 metadata）。請將 workflow 先合併到準備發布的 commit，再由該 commit 建立 tag：

```bash
# 請先自行確認要發布的 commit，再執行；這會觸發 image 發布
git tag v1.0.0
git push origin v1.0.0
```

每個 matrix job：

1. 使用該 job 的 `GITHUB_TOKEN` 登入 GHCR，僅此 job 取得 `packages: write`。
2. 以 `ADAPTER` 建置獨立 `linux/amd64` image，注入 `GIT_VERSION` 與 `GIT_REVISION` labels。
3. 在 runner 上啟動該 image，檢查 HTTP `/health`；失敗不推送。
4. 推送 `ghcr.io/thomas-chu-30/api-websock-containers/{adapter}:{git-tag}`。
5. 產出獨立 artifact：`deploy-api`、`deploy-websocket`，各含 `deploy.env`。

`deploy.env` 的 `IMAGE` 為實際 push 後解析出的 **digest reference**，`IMAGE_TAG` 為版本 tag reference。不要重用／移動已發布的版本 tag；部署採 digest 可避免 tag 日後被覆寫影響執行版本。

兩個 job 都成功後，`release-manifest` 下載兩份 artifact，產出 `release-images` artifact（`release.env`），內容包含 `API_IMAGE`、`WEBSOCKET_IMAGE`。沒有使用 matrix job 的單一 output，避免其中一個服務覆蓋另一個結果。若其中一個 job 失敗，另一個 image 可能已推送，但不會產生完整 release manifest。

GitHub Actions 必須啟用，repository／organization policy 必須允許 `GITHUB_TOKEN` 寫入 packages；若 GHCR package 已存在，也需要授權該 repo 的 Actions 存取。公開 repo **不代表** GHCR package 自動公開，請另行設定 package visibility。未設定 AWS 憑證，也不會自動部署。

## Deploy：只拉取既有 image，不重新建置

從成功的 tag workflow 下載 `release-images`，解壓取得 `release.env`。以下命令在**你選定的 Docker 主機**執行；本 repo 不會自動登入伺服器或更新 ECS：

```bash
# 私人 GHCR package 需先在主機安全地執行 docker login ghcr.io
# release.env 必須來自同一次成功的 release workflow
# 可於 release.env 另外設定 API_PORT / WS_PORT / CORS_ORIGINS

docker compose --env-file release.env -f docker-compose.deploy.yml config --quiet
docker compose --env-file release.env -f docker-compose.deploy.yml pull
docker compose --env-file release.env -f docker-compose.deploy.yml up -d --no-build --wait
```

部署檔是獨立 Compose 入口，**不要**與本機的 `docker-compose.yml` 合併。它沒有 `build` 區段；缺少任一 image reference 會立即報錯。健康檢查繼承自 image。

若只更新某一服務，可以只更換 `release.env` 中對應的 image digest，並在 `pull` 與 `up` 命令最後加上 `api` 或 `websocket`。回滾時改用先前成功 release 的 digest，重跑同樣部署命令；不重建 image。

這裡對應到參考流程中的「build 一次、deploy 選 image」，但部署目標先實作為 Docker Compose，**不是已完成 ECR／ECS task definition 整合**。若未來要改 ECR，只需替換 registry 登入、image namespace 與相關權限；ECS rollout 仍需實際 cluster、service、task definition 與 IAM 設定。

## 環境變數

`.env` 供 Compose 插值使用；直接執行 Node **不會自動載入** `.env`。

| 環境變數 | 預設 | 用途 |
| --- | --- | --- |
| `API_PORT` | `3000` | Compose API 主機發布埠 |
| `WS_PORT` | `3001` | Compose Socket.IO 主機發布埠 |
| `CORS_ORIGINS` | `http://localhost:5173` | 逗號分隔的瀏覽器來源 allowlist |
| `PORT` | API `3000` / WS `3001` | 各 Node 程序監聽埠；Compose 已分別設定 |

瀏覽器從其他來源連線時，請明確設定 `CORS_ORIGINS`。CORS 不是身分驗證，也不能阻擋所有非瀏覽器或直接 WebSocket 用戶端。

## REST API

```bash
curl http://localhost:3000/users
curl http://localhost:3000/messages
curl -X POST http://localhost:3000/messages \
  -H 'Content-Type: application/json' \
  -d '{"userId":"user-1","text":"Hello API"}'
```

- `GET /users`：兩筆 mock 使用者，ID 為 `user-1`、`user-2`。
- `GET /messages`：該 API 程序內的 mock 訊息。
- `POST /messages`：建立訊息，成功回傳 HTTP 201。
- 非法 userId、空白訊息、超過 500 字元或額外欄位會回傳 HTTP 400。

## Socket.IO 使用方式

以下程式可在專案內以 `node` 執行；瀏覽器專案需要自行安裝 `socket.io-client`。

```javascript
const { io } = require('socket.io-client');
const socket = io('http://localhost:3001', { transports: ['websocket'] });

socket.on('message', message => console.log('收到房間訊息', message));
socket.on('connect', async () => {
  try {
    const joined = await socket.timeout(3000).emitWithAck('joinRoom', { room: 'general' });
    if (!joined.ok) throw new Error(joined.error);
    const sent = await socket.timeout(3000).emitWithAck('sendMessage', {
      room: 'general', userId: 'user-1', text: 'Hello Socket.IO',
    });
    console.log(sent);
  } catch (error) {
    console.error(error);
  }
});
socket.on('connect_error', console.error);
// 不再使用時呼叫 socket.disconnect()
```

事件：

| 事件 | 輸入 | acknowledgement |
| --- | --- | --- |
| `joinRoom` | `{ room }` | `{ ok: true, room }` 或 `{ ok: false, error }` |
| `sendMessage` | `{ room, userId, text }` | `{ ok: true, message }` 或 `{ ok: false, error }` |
| `message`（伺服器廣播） | 無 | 僅該房間成員收到訊息，包含傳送者 |

房間名稱限制為 1–64 個英數字、底線或連字號；每條連線最多加入 20 個聊天房間。訊息需先加入房間才能傳送，userId 與文字限制同 REST API。錯誤碼包括 `INVALID_PAYLOAD`、`NOT_IN_ROOM`、`ROOM_LIMIT`。重新連線後需重新加入房間。

## Mock 資料與部署限制

- 共用的是程式碼與初始資料，不是執行中的記憶體；API 與 Socket.IO 各自持有獨立狀態。
- API 建立訊息**不會**觸發 Socket.IO 廣播；Socket.IO 訊息也不會出現在 API 查詢中。
- 重啟後回到初始 mock 資料；每個程序最多保留 1,000 筆訊息，超過時移除最舊一筆。
- 未提供 WebSocket 歷史訊息查詢或多副本同步。未來如需同步，可設計資料庫與 Redis pub/sub 等機制，現在沒有引入第三個 Container。
- 無登入與房間權限；用戶可以宣稱任一 mock userId、加入任一合法房間。這是測試資料而非身分識別。
- 未提供完整 rate limiting；正式對外服務前需補上驗證、授權、TLS、限流、監控與適當的反向代理設定。

## 測試

```bash
npm test
npm audit
docker compose config --quiet
```

`npm test` 先編譯兩個服務，再以獨立 Node 子程序與動態埠啟動，使用真實 HTTP 與 Socket.IO client 驗證：健康檢查、mock 資料建立與查詢、輸入拒絕、房間加入與權限限制、房間廣播隔離、跨程序狀態獨立與房間數量上限。測試結束會關閉連線與子程序。

測試另外會複製單一 adapter 的編譯輸出至暫存目錄，以實際的 `scripts/start-container.cjs` 啟動服務，驗證容器預期的目錄布局、只包含選定服務的輸出，以及非法 ADAPTER 的拒絕行為。此檢查沿用本機 node_modules，並非完整的 production image 測試。

測試不依賴 Docker，也不代表 Docker image 已經建置或啟動成功。版本 tag 的 CI 另有真正的 image 建置與 Container 健康檢查；本機驗證兩個 Container 請另外執行前述 Compose 指令。
