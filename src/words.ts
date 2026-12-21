/**
 * 增强型 LRC 逐字时间戳（`<mm:ss.xxx>`）解析、平移、截断与进度计算模块。
 *
 * 所有导出均为纯函数，零 DOM / Node / Electron 依赖。
 * 不变量：解析出的 `words` 按原顺序拼接后与纯文本一致（`words.map(w => w.text).join('') === text`），
 * 且经 `finalizeWordsTimeline` 规范化后每个词均具有有限非负整数毫秒的 `time <= endTime`。
 */

export interface LyricWord {
  time: number;
  endTime: number;
  text: string;
}

export interface RawLyricWord {
  time: number;
  endTime: number | null;
  text: string;
}

const WORD_TIME_GLOBAL_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d+))?>/g;
const WORD_TIME_TEST_RE = /<\d{1,3}:\d{2}(?:[.:]\d+)?>/;

/** 行尾最后一词缺失显式结束时间时的估算参数（毫秒）。 */
const DEFAULT_LAST_WORD_MIN_MS = 400;
const DEFAULT_LAST_WORD_CHAR_MS = 240;
const DEFAULT_LAST_WORD_MAX_MS = 2200;

/**
 * 判断原始歌词行是否包含增强型逐字时间戳标记 `<mm:ss.xxx>`。
 */
export function hasWordTimestamps(rawText: string): boolean {
  return typeof rawText === 'string' && WORD_TIME_TEST_RE.test(rawText);
}

/**
 * 剥离歌词行中的全部 `<mm:ss.xxx>` 逐字时间标记，返回纯文本。
 */
export function stripWordTimestamps(rawText: string): string {
  if (typeof rawText !== 'string') return '';
  return rawText.replace(WORD_TIME_GLOBAL_RE, '');
}

/** 将单个时间正则匹配结果换算为毫秒（小数不足 3 位右侧补零，如 `.5` -> `500ms`）。 */
function parseTagMs(match: RegExpExecArray): number {
  const min = parseInt(match[1], 10);
  const sec = parseInt(match[2], 10);
  const ms = parseInt((match[3] || '0').padEnd(3, '0').slice(0, 3), 10);
  return min * 60 * 1000 + sec * 1000 + ms;
}

/**
 * 从含 `<mm:ss.xxx>` 标记的单行原文提取逐字时间片段。
 *
 * 保留词间空格以维持原始拼接文本；行尾若带有闭合时间戳（如 `word<00:05.200>`），
 * 将作为最后一词的 `endTime`，否则暂置为 `null` 由 `finalizeWordsTimeline` 补齐。
 *
 * @param rawText 去掉行首 `[mm:ss.xxx]` 后的原始行正文
 * @param lineStartTimeMs 该行起始时间（毫秒）
 */
export function parseEnhancedWords(
  rawText: string,
  lineStartTimeMs: number
): { text: string; words: RawLyricWord[] | undefined } {
  if (typeof rawText !== 'string' || !hasWordTimestamps(rawText)) {
    return { text: typeof rawText === 'string' ? rawText.trim() : '', words: undefined };
  }

  const baseTime = Number.isFinite(lineStartTimeMs) ? Math.max(0, lineStartTimeMs) : 0;
  const regex = new RegExp(WORD_TIME_GLOBAL_RE.source, 'g');
  const rawTokens: RawLyricWord[] = [];
  let lastIndex = 0;
  let currentTime = baseTime;
  let trailingEndTime: number | null = null;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawText)) !== null) {
    const chunk = rawText.slice(lastIndex, match.index);
    const tagTime = Math.max(currentTime, parseTagMs(match));
    if (chunk.length > 0) {
      rawTokens.push({
        time: currentTime,
        endTime: tagTime,
        text: chunk,
      });
    }
    currentTime = tagTime;
    lastIndex = match.index + match[0].length;
  }

  const tail = rawText.slice(lastIndex);
  if (tail.length > 0) {
    rawTokens.push({
      time: currentTime,
      endTime: null,
      text: tail,
    });
  } else if (rawTokens.length > 0) {
    trailingEndTime = currentTime;
  }

  // 去掉整行首尾纯空白片段及首尾多余空白，保证 words 拼接结果与 plainText 严格一致；
  // 词间纯空白片段并入前一个词，避免渲染时出现无文本高亮节点。
  while (rawTokens.length > 0) {
    rawTokens[0].text = rawTokens[0].text.replace(/^\s+/, '');
    if (rawTokens[0].text.length === 0) {
      rawTokens.shift();
    } else {
      break;
    }
  }
  while (rawTokens.length > 0) {
    const lastIdx = rawTokens.length - 1;
    rawTokens[lastIdx].text = rawTokens[lastIdx].text.replace(/\s+$/, '');
    if (rawTokens[lastIdx].text.length === 0) {
      rawTokens.pop();
    } else {
      break;
    }
  }

  const words: RawLyricWord[] = [];
  for (const token of rawTokens) {
    if (token.text.length === 0) continue;
    if (/^\s+$/.test(token.text) && words.length > 0) {
      const prev = words[words.length - 1];
      // 只把空白文本并入前词以维持纯文本拼接不变量，不覆盖前词已有的闭合 endTime，
      // 避免词间休止符（如 `<00:10.00>Wait<00:10.40> <00:13.40>for`）把前词拖长到休止结束。
      prev.text += token.text;
      continue;
    }
    words.push(token);
  }
  if (words.length === 0) {
    return { text: '', words: undefined };
  }

  if (trailingEndTime !== null && words[words.length - 1].endTime === null) {
    words[words.length - 1].endTime = Math.max(words[words.length - 1].time, trailingEndTime);
  }

  // 补齐相邻词的 endTime，并确保时间轴单调不减。
  for (let i = 0; i < words.length - 1; i++) {
    const word = words[i];
    if (word.endTime === null) {
      word.endTime = Math.max(word.time, words[i + 1].time);
    } else {
      word.endTime = Math.max(word.time, word.endTime);
    }
  }

  const plainText = words
    .map((w) => w.text)
    .join('')
    .trim();
  return { text: plainText, words };
}

/**
 * 整体平移逐字时间片段（返回新数组，不修改原数组），用于多时间戳展开与 `[offset:]` 校正。
 *
 * @param words
 * @param deltaMs 偏移毫秒数（可为负，结果下限夹紧到 0）
 */
export function shiftWords(
  words: readonly RawLyricWord[] | undefined,
  deltaMs: number
): RawLyricWord[] | undefined {
  if (!Array.isArray(words) || words.length === 0) return undefined;
  const delta = Number(deltaMs) || 0;
  return words.map((w) => ({
    time: Math.max(0, w.time + delta),
    endTime: w.endTime === null || w.endTime === undefined ? null : Math.max(0, w.endTime + delta),
    text: w.text,
  }));
}

/**
 * 行内双语拆分后按原文字符长度截断词片段（返回新数组），保证截断后文本与原文长度一致。
 *
 * @param words
 * @param targetLength 原文字符数
 */
export function sliceWordsByLength(
  words: readonly RawLyricWord[] | undefined,
  targetLength: number
): RawLyricWord[] | undefined {
  if (!Array.isArray(words) || words.length === 0 || targetLength <= 0) return undefined;
  const out: RawLyricWord[] = [];
  let remaining = targetLength;
  for (const word of words) {
    if (remaining <= 0) break;
    if (word.text.length <= remaining) {
      out.push({ ...word });
      remaining -= word.text.length;
    } else {
      const clipped = word.text.slice(0, remaining).replace(/\s+$/, '');
      if (clipped.length > 0) {
        out.push({ ...word, text: clipped });
      }
      remaining = 0;
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 排序与双语合并完成后，为缺少行尾结束时间的最后一个词估算并补齐 `endTime`，
 * 同时将所有词时间戳规范化为非负整数毫秒。
 *
 * 估算值受 `[400ms, 2200ms]` 与下一行起始时间双重约束，避免跨行拖尾。
 */
export function finalizeWordsTimeline<T extends { time: number; words?: RawLyricWord[] }>(
  lines: T[]
): Array<Omit<T, 'words'> & { words?: LyricWord[] }> {
  if (!Array.isArray(lines)) {
    return lines as unknown as Array<Omit<T, 'words'> & { words?: LyricWord[] }>;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!Array.isArray(line.words) || line.words.length === 0) continue;

    const last = line.words[line.words.length - 1];
    if (last.endTime === null || last.endTime === undefined || last.endTime < last.time) {
      const nextLine = lines[i + 1];
      const estimatedDuration = Math.min(
        DEFAULT_LAST_WORD_MAX_MS,
        Math.max(DEFAULT_LAST_WORD_MIN_MS, last.text.trim().length * DEFAULT_LAST_WORD_CHAR_MS)
      );
      if (nextLine && Number.isFinite(nextLine.time) && nextLine.time > last.time) {
        last.endTime = Math.min(nextLine.time, last.time + estimatedDuration);
      } else {
        last.endTime = last.time + estimatedDuration;
      }
    }

    for (const word of line.words) {
      word.time = Math.max(0, Math.round(word.time));
      word.endTime = Math.max(word.time, Math.round(word.endTime ?? 0));
    }
  }
  return lines as unknown as Array<Omit<T, 'words'> & { words?: LyricWord[] }>;
}

/**
 * 计算指定播放时刻 `timeMs` 下单个词的进度比例（范围 `[0, 1]`）。
 *
 * @param word
 * @param timeMs 当前播放时间（毫秒）
 */
export function computeWordProgress(
  word: Pick<LyricWord, 'time' | 'endTime'> | null | undefined,
  timeMs: number
): number {
  if (!word) return 0;
  if (timeMs <= word.time) return 0;
  if (timeMs >= word.endTime) return 1;
  const span = word.endTime - word.time;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (timeMs - word.time) / span));
}
