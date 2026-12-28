# 霓虹堡垒 —— 外部脚本控制接口说明

让外部脚本在**游戏网页保持打开、画面实时运行**的情况下游玩游戏：移动英雄、建造、升级、出售、销毁、释放技能、开波、调速等。

## 0. 在工具平台中一键启停桥接（推荐）

霓虹堡垒现已作为带 **Node 后端**的工具运行（`type: "local"`，`main: "app.js"`），无需手动开命令行：

1. 在工具平台里打开（或重开一次）「霓虹堡垒」。平台会在后台以无窗口方式启动它的 Node 服务（默认端口 `35556`），并**自动启动桥接服务**。
2. 游戏画面右下角有 **桥接服务状态面板**（点标题「详情」可展开/收起）：
   - **状态灯**：灰 = 已停止，黄 = 启动中/处理中，绿 = 运行中，红 = 异常（如端口冲突）。
   - **启动桥接 / 停止桥接** 按钮：直接控制后台桥接服务启停，停止后外部脚本请求会被拒绝（返回 503），启动后约 1 秒内恢复可用。
   - 同时展示：连接地址、外部固定端口（`http://127.0.0.1:35600`）、已连接客户端数、最近执行指令，以及「复制地址」按钮。
3. **外部脚本固定连接 `http://127.0.0.1:35600` 即可**（工具自身的 `35556` 端口同样提供桥接接口）。关闭工具平台的「霓虹堡垒」工具时，它的 Node 后端和桥接服务会一起退出，不留后台残留。
4. 纯静态网页模式（不通过平台后端启动）时，面板会显示「外部」，需运行 `node game-bridge.mjs` 提供外部桥接服务。

## 1. 启动步骤

1. **启动桥接服务**（只需一个终端）：
   ```bash
   node game-bridge.mjs
   # 默认监听 http://127.0.0.1:35600，可用 --port 指定其它端口
   ```
2. **打开游戏网页**（保持窗口开着，你就能实时看到游戏过程和进度）：
   - 方式 A：在小工具平台里打开「霓虹堡垒」工具。
   - 方式 B：直接用浏览器打开本地静态服务，例如在本目录执行 `python -m http.server 8000`，浏览器访问 `http://localhost:8000`。
   - 游戏画面右下角出现 **「🟢 脚本控制 已连接」** 即表示桥接就绪。
   - 若浏览器页面之前已打开，刷新一次即可加载新接口。
3. 脚本控制期间已自动关闭「切窗口/最小化自动暂停」，你切到终端看脚本时游戏仍会继续运行（也可调 `gameAPI.preventAutoPause = false` 恢复）。

## 2. 调用方式（任选其一）

### 方式 A：HTTP 接口（Python / Node / curl 等任意脚本）

- `GET  http://127.0.0.1:35600/health` — 查看桥接和页面连接状态
- `GET  http://127.0.0.1:35600/state?detail=0&grid=1` — 获取当前战局快照（`detail=0` 不含逐个敌人/塔列表，`grid=1` 附带地图格子二维数组）
- `POST http://127.0.0.1:35600/command` — 发送指令，**同步返回执行结果**：

```bash
curl -X POST http://127.0.0.1:35600/command ^
  -H "Content-Type: application/json" ^
  -d "{\"action\":\"build\",\"type\":\"pulse\",\"gx\":12,\"gy\":12}"
```

批量执行（一次 HTTP 请求跑一串操作）：
```json
{ "actions": [
  { "action": "build", "type": "pulse", "gx": 12, "gy": 12 },
  { "action": "upgrade", "gx": 12, "gy": 12 },
  { "action": "nextWave" }
], "stopOnError": true }
```

Python 直接用附带的 `game_client.py`：
```python
from game_client import GameClient
g = GameClient()
g.wait_ready()
g.do("startLevel", level=0)
g.do("build", type="pulse", gx=12, gy=12)
print(g.state())
```

### 方式 B：页面内 `window.gameAPI`（浏览器 F12 控制台 / Playwright / WebView 注入）

```js
await gameAPI.startLevel(0);            // 第 1 关（0~5，'endless' 无尽，'stress' 压力测试）
gameAPI.build('pulse', 12, 12);         // 在瓦片 (12,12) 建脉冲炮塔
gameAPI.upgrade({ gx: 12, gy: 12, count: 2 });
await gameAPI.moveTo({ gx: 14, gy: 13 }); // 自动寻路移动（返回 Promise）
gameAPI.nextWave();
gameAPI.snapshot();                     // 获取完整状态
```

## 3. 坐标系说明

- 地图为 `29 × 19` 格（`COLS=29, ROWS=19`），每格 `TILE=40` 像素，画布逻辑尺寸 `1160×760`。
- `gx, gy` 是瓦片索引（`0..28`、`0..18`），用于建造/升级/出售/定位建筑。
- `x, y` 是像素坐标（`tileC(gx) = gx*40+20`）。核心默认在 `(13..15, 8..10)`，中心 `(14*40+20, 9*40+20) = (580, 380)`。

## 4. 全部指令（action）

| action | 参数 | 说明 |
|---|---|---|
| `startLevel` / `start` | `level` (0~5 / `"endless"` / `"stress"`) | 开始指定关卡 |
| `restoreRun` / `restore` | 无 | 恢复上次自动存档 |
| `toMenu` / `save` | 无 | 回主菜单 / 立即存档 |
| `state` / `snapshot` | `detail`(默认true), `grid`(默认false) | 获取战局状态、塔/敌人列表、能量、波次、核心血量、英雄冷却等 |
| `canPlace` | `gx, gy, type` | 检查能否建造（含路径连通、能量、解锁、占位检查） |
| `build` / `buildTower` | `type, gx, gy` 或 `positions:[{gx,gy},...]` | 建造。类型见 `pulse, tesla, laser, missile, cryo, emp, graviton, shield, repair, wall, bomb, mine, rift, execute, lava, mire, spore`（各关解锁类型不同，见快照 `levelTowers`） |
| `upgrade` / `upgradeTower` | `gx, gy, count`(可选) | 升级指定建筑 |
| `sell` | `gx, gy` | 出售建筑，返还 70% 投入能量 |
| `destroy` / `demolish` | `gx, gy, refund`(可选 0~1 比例或 `"sell"`) | 直接销毁（默认无返还；`refund:1` 可全额返还） |
| `move` | `dir:"up/down/left/right"` 或 `dx,dy` 或 `keys:["w","d"]`，`durationMs`(默认300，0=持续) | 按方向移动英雄 |
| `moveTo` | `x,y` 或 `gx,gy`，`dash`(默认true)，`wait`(默认true)，`timeoutMs` | 自动 BFS 寻路移动到目标点（绕过塔墙） |
| `stopMove` | 无 | 停止移动 |
| `dash` / `nova` | `dash` 可带 `dx,dy` | 冲刺 / 新星脉冲技能 |
| `shoot` | `x, y, durationMs` | 朝坐标按住左键射击 |
| `aimAt` | `x, y` | 瞄准坐标 |
| `setAutoFire` / `toggleAutoFire` | `enabled`(true/false) | 智能自瞄开关 |
| `upgradeHero` | 无 | 升级英雄 |
| `repairCore` | 无 | 修复核心（无尽模式可用） |
| `nextWave` | 无 | 提前开波（准备阶段有效，可获提前奖励） |
| `fireExecute` | `gx, gy`（塔位置）+ `x, y`（落点像素） | 处决者塔手动打击 |
| `pause` | `paused`(true/false，不传切换) | 暂停 / 继续 |
| `setSpeed` | `speed`(1~10 整数) | 设置游戏倍速 |
| `press` | `key`（如 `w`,`e`,`q`,`p`,`n`,`h`,`r`,`u`,`x`,`space`） | 模拟一次按键逻辑 |
| `select` / `setBuildType` | `gx,gy` / `type` | 选中建筑 / 设置当前建造类型 |
| `batch` | `actions:[...]`, `stopOnError` | 批量顺序执行 |
| `wait` | `seconds` | 等待指定秒数后再执行下一条 |
| `exec` | `code`（JS 表达式，作用域含 `game, api, TOWERS, ENEMIES, LEVELS`） | 执行自定义 JS 代码（高级扩展） |
