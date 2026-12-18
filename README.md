# NestJS API 與 WebSocket 雙容器範例

同一份 TypeScript 專案包含兩個可獨立建置、執行與部署的 NestJS 服務，資料全部使用記憶體 mock，不需資料庫或 Redis。

> 此專案是示範，不包含登入、授權、持久化或跨服務資料同步。WebSocket 使用 **Socket.IO 協定**，不是原生 `WebSocket` 客戶端可直接連線的 raw WebSocket。

## 專案結構

```text
apps/api/src/main.ts          REST API 與健康檢查
apps/websocket/src/main.ts    Socket.IO gateway 與健康檢查
libs/shared/src/index.ts     共用 DTO、型別與 mock 初始資料
tests/integration.test.cjs    真實服務整合測試
Dockerfile                   分別建置 api / websocket targets
docker-compose.yml           啟動兩個獨立 Container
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

Compose 僅包含 `api`、`websocket` 兩個服務，分別使用 Dockerfile 的同名 target。容器以非 root 帳號執行，各自有健康檢查，對主機的發布埠預設只綁定 `127.0.0.1`。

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

測試不依賴 Docker，也不代表 Docker image 已經建置或啟動成功。驗證兩個 Container 請另外執行前述 Compose 指令。
