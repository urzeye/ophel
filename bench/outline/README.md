# 大纲提取性能基准

测量 `ChatGPTAdapter.extractOutline`（大纲刷新的核心开销）在不同会话规模与
字数统计配置下的耗时。生产链路：MutationObserver → 防抖（300ms）→
`OutlineManager._doRefresh` → `extractOutlineForSource` → `extractOutline`。

## 运行

```bash
pnpm bench:outline:run
```

环境要求：Node.js ≥ 22（运行器使用内置 fetch/WebSocket）与本机 Chrome/Chromium；
非标准安装路径用 `CHROME_PATH` 环境变量指定浏览器可执行文件。

该命令会：

1. 用 esbuild 把 `bench/outline/bench.ts`（含真实适配器代码）打包为
   `bench/outline/dist/bench.iife.js`；
2. 启动本地静态服务与无头 Chrome（通过 CDP 驱动，仅用 Node 内置
   fetch/WebSocket，无额外依赖）；
3. 每个场景在独立浏览器 target 中加载 `PASSES=3` 次，每次页面内预热 3 轮、
   计时 15 轮；
4. 汇总写入 `bench/outline/results/baseline.json` 并在终端输出表格。

也可以只构建后在任意浏览器手动打开页面查看：

```bash
pnpm bench:outline          # 仅构建
python3 -m http.server 8123 # 于仓库根目录
# 打开 http://localhost:8123/bench/outline/
```

## 场景说明

| 场景           | 含义                                                        |
| -------------- | ----------------------------------------------------------- |
| `wc-off(默认)` | `showWordCount=false`（默认配置），仅抽取标题与用户提问     |
| `wc-on 未变`   | 开启字数统计、内容无变化（命中 `outlineWordCountCache`）    |
| `wc-on 变化`   | 开启字数统计、内容有变化（每次用全新适配器实例 = 缓存全冷） |

每种配置覆盖 50 / 100 / 200 轮会话（1 轮 = 1 条用户提问 + 1 条助手回复），
用于观察复杂度曲线。

## 注意

- 必须在隔离模式（`?scenario=N`，运行器默认）下解读结果：同一页面连续跑多个
  场景会让先执行场景的 GC 压力落到后执行场景的计时段内，产生几 ms 级的系统性偏差。
- fixture 由固定种子生成（`bench/outline/fixture.ts`），内容确定、可跨版本对比。
- 亚毫秒场景（wc-off）单次测量受计时器精度与调度影响波动相对较大，关注中位数。
