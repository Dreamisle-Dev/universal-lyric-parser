# universal-lyric-parser

零依赖的 LRC 歌词解析器，支持自动双语拆分、模糊时间戳双语合并与增强型逐字时间戳（`<mm:ss.xxx>`），供 [音梦屿（Dreamisle）](https://github.com/Dreameisle-Dev/Dreamisle-electron) 及其他音乐播放器使用。

中文 | [English](./README.en.md)

## 功能

- **标准 LRC 解析**：解析 `[ti:]`、`[ar:]`、`[al:]`、`[by:]`、`[offset:]` 元数据标签，支持单行多时间戳展开、UTF-8 BOM 清理与 `//` 占位跳过。
- **行内双语自动拆分**：
  - 显式分隔符：窄空格（`\u2009`）、制表符（`\t`）、` | `；
  - 跨文字体系括号译文：识别 `Believer (信徒)` 等译文，不误拆 `爱错 (Leehom Wang)`、`Something (Live)`；
  - 跨语种空格跳变：覆盖拉丁/西里尔/希腊文、中日韩、阿拉伯/泰文/天城文/希伯来文，通过全曲 ≥ 30% 阈值门控避免单语歌词误拆。
- **同时间戳双语合并**：在指定容差（默认 `50ms`）内合并相邻原文与译文，自动避开冒号结尾的说话人/分段提示（如 `合唱：`）以及已唱完的逐字歌词行。
- **增强型逐字 LRC（`<mm:ss.xxx>`）**：提取逐字时间片段，支持多时间戳平移、`[offset:]` 同步校正、双语拆分截断、尾词结束时间补全与单字进度计算。
- **可选制作信息钩子**：通过 `options.isCreditLine` 接入外部制作信息过滤器（如 [lyrics-without-credits](https://github.com/Dreameisle-Dev/lyrics-without-credits)），使制作信息行不干扰 30% 双语预检与同时间戳合并。

## 运行环境

- Node.js 20+ 或支持标准 ESM 的运行环境（已在 Node 20/22 与 Electron 40 验证）。
- 零第三方运行时依赖，无 DOM 依赖，无需构建步骤。

## 引入方式

本项目暂未发布到 npm，可通过 Git Submodule 或直接克隆源码使用：

```bash
git submodule add https://github.com/Dreameisle-Dev/universal-lyric-parser.git packages/universal-lyric-parser
```

```js
import UniversalLyricParser, {
  parse,
  parseSyncLyrics,
  getCurrentIndex,
  computeWordProgress,
} from './packages/universal-lyric-parser/src/index.js';

// 1. 解析 LRC 文本（支持双语与逐字时间戳）
const { metadata, lines } = parse(`
[ti:Example]
[00:01.00]<00:01.00>Hello <00:01.50>world<00:02.00>
[00:01.00]你好世界
`);
// lines[0] => {
//   time: 1000,
//   text: 'Hello world',
//   translation: '你好世界',
//   words: [
//     { time: 1000, endTime: 1500, text: 'Hello ' },
//     { time: 1500, endTime: 2000, text: 'world' },
//   ]
// }

// 2. 二分查找当前播放行与逐字进度
const activeIndex = getCurrentIndex(lines, 1250); // 0
const progress = computeWordProgress(lines[0].words[0], 1250); // 0.5

// 3. 搭配 lyrics-without-credits 使用（可选）
// import { isCreditLine, stripCreditLines } from './packages/lyrics-without-credits/src/index.js';
// const parsed = UniversalLyricParser.parse(lrcText, { timeToleranceMs: 50, isCreditLine });
// const cleanLines = stripCreditLines(parsed.lines);

// 4. 解析毫秒时间戳同步歌词数组（如音频内嵌 syncText）
const syncParsed = parseSyncLyrics([
  { timestamp: 1000, text: 'Believer (信徒)' },
]);
```

## API

| 导出 | 说明 |
| --- | --- |
| `parse(lrc, optionsOrTolerance?)` / `UniversalLyricParser.parse(...)` | 解析 LRC 文本为 `{ metadata, lines }`。第二参数可传容差毫秒数（默认 `50`），或传 `{ timeToleranceMs?, isCreditLine? }`。 |
| `getCurrentIndex(lines, currentTimeMs)` / `UniversalLyricParser.getCurrentIndex(...)` | 二分查找当前播放行下标，未到达第一行或空数组返回 `-1`。 |
| `parseSyncLyrics(syncText, optionsOrTolerance?)` | 将 `[{ timestamp, text }]` 转为 LRC 并走统一双语/逐字解析流程。 |
| `formatSyncLyricsToLrc(syncText)` | 将毫秒时间戳数组序列化为标准 LRC 字符串。 |
| `hasWordTimestamps(rawText)` / `stripWordTimestamps(rawText)` | 检测或剥离 `<mm:ss.xxx>` 逐字时间标记。 |
| `parseEnhancedWords(rawText, lineStartTimeMs)` | 提取单行逐字时间片段 `{ text, words }`。 |
| `shiftWords(words, deltaMs)` | 整体平移逐字时间片段（返回新数组）。 |
| `sliceWordsByLength(words, targetLength)` | 按原文字符数截断逐字时间片段（返回新数组）。 |
| `finalizeWordsTimeline(lines)` | 为缺失行尾结束时间的末词补齐估算 `endTime` 并取整。 |
| `computeWordProgress(word, timeMs)` | 计算单个词在 `timeMs` 时刻的进度（`0..1`）。 |

TypeScript 类型声明见 [types/index.d.ts](./types/index.d.ts)。

## 边界说明

- **不包含制作信息过滤规则**：需要剔除作词/作曲/版权等非歌词行时，可通过 `options.isCreditLine` 配合 [lyrics-without-credits](https://github.com/Dreameisle-Dev/lyrics-without-credits) 使用。
- **不包含编码检测与静态纯文本降级**：需先将 `.lrc` 字节流解码为字符串；不含任何 `[mm:ss]` 时间戳的纯文本输入将返回空 `lines`。
- **不含 DOM / UI 渲染逻辑**：只负责解析与时间计算，具体渲染由调用方实现。

## 测试与贡献

```bash
npm test
```

提交问题或 PR 请参考 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## License

[MIT](./LICENSE)
