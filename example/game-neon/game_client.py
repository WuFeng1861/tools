"""
霓虹堡垒 Python 控制客户端（仅依赖标准库，无需 pip install）
使用前：
  1. 启动桥接：node game-bridge.mjs
  2. 保持游戏网页打开（浏览器 http://localhost:8000 或平台内的游戏窗口均可）
"""
import json
import time
import urllib.request
import urllib.error

BASE_URL = "http://127.0.0.1:35600"


class GameClient:
    def __init__(self, base_url=BASE_URL, timeout=35):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def _post(self, path, payload):
        req = urllib.request.Request(
            self.base_url + path,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            try:
                data = json.loads(body)
            except Exception:
                raise RuntimeError(f"HTTP {e.code}: {body}") from None
            raise RuntimeError(data.get("error", f"HTTP {e.code}")) from None

    def health(self):
        with urllib.request.urlopen(self.base_url + "/health", timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))

    def wait_ready(self, timeout=30):
        """等待游戏网页连接上桥接"""
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                h = self.health()
                if h.get("online"):
                    return True
            except Exception:
                pass
            time.sleep(0.5)
        raise TimeoutError("等待游戏页面连接超时，请确认游戏网页已打开且 bridge URL 正确")

    def state(self, grid=False, detail=True):
        q = []
        if grid:
            q.append("grid=1")
        if not detail:
            q.append("detail=0")
        url = self.base_url + "/state" + ("?" + "&".join(q) if q else "")
        with urllib.request.urlopen(url, timeout=self.timeout) as r:
            return json.loads(r.read().decode("utf-8"))["state"]

    def do(self, action, **params):
        """执行单条指令，返回指令结果（失败抛异常或返回 ok=False）"""
        payload = {"action": action, **params}
        return self._post("/command", payload)["result"]

    def batch(self, actions, stop_on_error=False):
        """一次发送多条指令，页面串行执行"""
        return self.do("batch", actions=actions, stopOnError=stop_on_error)


if __name__ == "__main__":
    g = GameClient()
    g.wait_ready()
    # 开第 1 关
    print(g.do("startLevel", level=0))
    # 在核心附近建两座脉冲炮塔
    print(g.do("build", type="pulse", gx=12, gy=12))
    print(g.do("build", type="pulse", gx=16, gy=12))
    # 英雄走到核心南侧并开波
    g.do("moveTo", gx=14, gy=13)
    print(g.do("nextWave"))
    # 循环查看战况并自动升级英雄 / 补塔（演示）
    for i in range(10):
        s = g.state(detail=False)
        print(f"t={s['time']}s 波次={s['wave']['idx']} 能量={s['energy']} 核心={s['core']['hp']} 敌人={s['counts']['enemies']}")
        time.sleep(1)
