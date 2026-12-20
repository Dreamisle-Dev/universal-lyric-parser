/**
 * 通用 LRC 歌词解析器。
 *
 * 核心能力：
 * 1. 元数据标签解析（`[ti:]`、`[ar:]`、`[al:]`、`[by:]`、`[offset:]`）与单行多时间戳展开；
 * 2. 增强型逐字时间戳（`<mm:ss.xxx>`）提取、偏移校正与尾词时长补全；
 * 3. 行内双语自动拆分：显式分隔符（窄空格 `\u2009`、制表符 `\t`、` | `）、跨文字体系括号译文，
 *    以及基于全曲 30% 阈值门控的跨语种空格跳变拆分；
 * 4. 同时间戳（含模糊容差）分段双语合并，自动避开说话人提示行与已唱完的逐字歌词行；
 * 5. 通过可选回调 `options.isCreditLine` 解耦制作信息识别（可按需接入 `lyrics-without-credits`）。
 */

import {
  type LyricWord,
  type RawLyricWord,
  finalizeWordsTimeline,
  hasWordTimestamps,
  parseEnhancedWords,
  shiftWords,
  sliceWordsByLength,
  stripWordTimestamps,
} from './words.js';

export interface LyricLine {
  time: number;
  text: string;
  translation?: string;
  words?: LyricWord[];
}

export interface LyricMetadata {
  title?: string;
  artist?: string;
  album?: string;
  by?: string;
  offset?: number;
}

export interface ParsedLyrics {
  metadata: LyricMetadata;
  lines: LyricLine[];
}

export interface SyncLyricItem {
  timestamp?: number;
  text?: string;
}

export interface ParseOptions {
  /** Fuzzy timestamp window in milliseconds for merging bilingual lines (default: 50). */
  timeToleranceMs?: number;
  /**
   * Optional predicate marking credit/non-lyric lines so they are excluded from
   * bilingual inline splitting, the 30% space-split heuristic, and same-timestamp merging.
   */
  isCreditLine?: (text: string) => boolean;
  /** Whether to perform inline bilingual splitting (default: true). */
  splitBilingual?: boolean;
}

interface NormalizedParseOptions {
  timeToleranceMs: number;
  isCreditLine: (text: string) => boolean;
  splitBilingual: boolean;
}

interface RawTimedEntry {
  time: number;
  text: string;
  words?: RawLyricWord[];
}

interface RawLyricLine {
  time: number;
  text: string;
  translation?: string;
  words?: RawLyricWord[];
}

interface InlineSplitResult {
  original: string;
  translation?: string;
}

const TRAILING_COLON_RE = /[:：]\s*$/;
const DEFAULT_TIME_TOLERANCE_MS = 50;
const NOOP_CREDIT_CHECK = (_text: string): boolean => false;
const LEADING_TIME_RE = /^((?:\[\d{1,3}:\d{2}(?:[.:]\d+)?\]\s*)+)/;
const TRAILING_TIME_RE = /(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d+)?\])+$/;
const BRACKET_PAIRS = new Map<string, string>([
  ['(', ')'],
  ['（', '）'],
  ['[', ']'],
  ['{', '}'],
  ['【', '】'],
]);

/**
 * 判断两条时间差在容差内的相邻行是否适合合并为「原文 + 翻译」。
 *
 * 排除以下两类非双语场景：
 * - 前一条以冒号结尾而当前条不以冒号结尾（如说话人/声部提示 `合唱：` 后紧跟第一句歌词）；
 * - 前一条带有逐字时间轴且末字结束时间已落在当前行开始之前（属于顺序衔接的两句歌词）。
 */
function isMergeableTranslationPair(existing: RawLyricLine, current: RawLyricLine): boolean {
  if (!existing.text || existing.translation || !current.text || current.translation) {
    return false;
  }

  if (TRAILING_COLON_RE.test(existing.text) && !TRAILING_COLON_RE.test(current.text)) {
    return false;
  }

  if (Array.isArray(existing.words) && existing.words.length > 0) {
    const lastWord = existing.words[existing.words.length - 1];
    const existingEnd =
      typeof lastWord.endTime === 'number' && Number.isFinite(lastWord.endTime)
        ? lastWord.endTime
        : lastWord.time;
    if (existingEnd > existing.time && existingEnd <= current.time) {
      return false;
    }
  }

  return true;
}

/** 规范化 `parse` 的第二参数：兼容直接传毫秒数值或选项对象。 */
function normalizeParseOptions(
  optionsOrTolerance?: number | ParseOptions
): NormalizedParseOptions {
  if (typeof optionsOrTolerance === 'number' && Number.isFinite(optionsOrTolerance)) {
    return {
      timeToleranceMs: Math.max(0, optionsOrTolerance),
      isCreditLine: NOOP_CREDIT_CHECK,
      splitBilingual: true,
    };
  }
  if (optionsOrTolerance && typeof optionsOrTolerance === 'object') {
    const rawTolerance = optionsOrTolerance.timeToleranceMs;
    return {
      timeToleranceMs:
        typeof rawTolerance === 'number' && Number.isFinite(rawTolerance)
          ? Math.max(0, rawTolerance)
          : DEFAULT_TIME_TOLERANCE_MS,
      isCreditLine:
        typeof optionsOrTolerance.isCreditLine === 'function'
          ? optionsOrTolerance.isCreditLine
          : NOOP_CREDIT_CHECK,
      splitBilingual: optionsOrTolerance.splitBilingual !== false,
    };
  }
  return {
    timeToleranceMs: DEFAULT_TIME_TOLERANCE_MS,
    isCreditLine: NOOP_CREDIT_CHECK,
    splitBilingual: true,
  };
}

export class UniversalLyricParser {
  static TIME_REGEX: RegExp = /\[(\d{1,3}):(\d{2})(?:[.:](\d+))?\]/g;
  static WORD_TIME_REGEX: RegExp = /<\d{1,3}:\d{2}(?:[.:]\d+)?>/g;
  static META_TAG_REGEX: RegExp = /^\[(ti|ar|al|by|offset):(.*)\]$/i;
  static BRACKET_REGEX: RegExp = /^(.*\S)\s*([（(\[{【])([^()\[\]{}（）【】]+)([）)\]}】])$/u;

  /** CJK 汉字/日文假名/韩文谚文检测，用于判断括号内外是否发生文字体系切换。 */
  static HAN_KANA_HANGUL_REGEX: RegExp =
    /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;

  /** 跨文字体系空格跳变正则（西文↔东亚、日韩→汉字、阿拉伯/泰文/天城文/希伯来文↔拉丁/汉字）。 */
  static WEST_TO_EAST_REGEX: RegExp =
    /^([\p{sc=Latin}\p{sc=Cyrillic}\p{sc=Greek}\p{N}\p{P}\s]+?)\s+([\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}].*)$/u;
  static EAST_TO_WEST_REGEX: RegExp =
    /^([\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{N}\p{P}\s]+?)\s+([\p{sc=Latin}\p{sc=Cyrillic}].*)$/u;
  static KOREAN_JAPANESE_TO_HAN_REGEX: RegExp =
    /^([\p{sc=Hangul}\p{sc=Hiragana}\p{sc=Katakana}\p{N}\p{P}\s]+?)\s+([\p{sc=Han}].*)$/u;
  static OTHER_SCRIPTS_REGEX: RegExp =
    /^([\p{sc=Arabic}\p{sc=Thai}\p{sc=Devanagari}\p{sc=Hebrew}\p{N}\p{P}\s]+?)\s+([\p{sc=Latin}\p{sc=Han}].*)$/u;
  static WEST_TO_OTHER_SCRIPTS_REGEX: RegExp =
    /^([\p{sc=Latin}\p{sc=Han}\p{N}\p{P}\s]+?)\s+([\p{sc=Arabic}\p{sc=Thai}\p{sc=Devanagari}\p{sc=Hebrew}].*)$/u;

  /**
   * 解析 LRC 文本为 `{ metadata, lines }`。
   *
   * @param lrcContent LRC 原文（可含 UTF-8 BOM）
   * @param optionsOrTolerance
   *   传入数字时表示同时间戳双语合并容差（毫秒）；传入对象时支持同时配置 `timeToleranceMs`、`isCreditLine` 与 `splitBilingual`。
   */
  static parse(
    lrcContent: string,
    optionsOrTolerance: number | ParseOptions = DEFAULT_TIME_TOLERANCE_MS
  ): ParsedLyrics {
    if (!lrcContent || typeof lrcContent !== 'string') {
      return { metadata: {}, lines: [] };
    }

    const { timeToleranceMs, isCreditLine, splitBilingual } =
      normalizeParseOptions(optionsOrTolerance);
    const normalizedText = lrcContent.charCodeAt(0) === 0xfeff ? lrcContent.slice(1) : lrcContent;
    const rawLines = normalizedText.split(/\r\n|\r|\n/);
    const metadata: LyricMetadata = {};
    const rawTimedEntries: RawTimedEntry[] = [];

    // 阶段 1：提取元数据标签与全部带时间戳的原始条目（单行多时间戳展开为多条并同步平移逐字时间）。
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const metaMatch = trimmed.match(this.META_TAG_REGEX);
      if (metaMatch) {
        const key = metaMatch[1].toLowerCase();
        const val = metaMatch[2].trim();
        if (key === 'ti') metadata.title = val;
        else if (key === 'ar') metadata.artist = val;
        else if (key === 'al') metadata.album = val;
        else if (key === 'by') metadata.by = val;
        else if (key === 'offset') metadata.offset = parseInt(val, 10) || 0;
        continue;
      }

      const leadingMatch = trimmed.match(LEADING_TIME_RE);
      if (!leadingMatch) continue;

      const matches = [...leadingMatch[1].matchAll(this.TIME_REGEX)];
      if (matches.length === 0) continue;

      const rawBody = trimmed.slice(leadingMatch[0].length).replace(TRAILING_TIME_RE, '').trim();
      const text = stripWordTimestamps(rawBody).trim();
      const firstTime =
        parseInt(matches[0][1], 10) * 60 * 1000 +
        parseInt(matches[0][2], 10) * 1000 +
        parseInt((matches[0][3] || '0').padEnd(3, '0').slice(0, 3), 10);
      const baseEnhanced = hasWordTimestamps(rawBody)
        ? parseEnhancedWords(rawBody, firstTime)
        : null;

      for (const match of matches) {
        const min = parseInt(match[1], 10);
        const sec = parseInt(match[2], 10);
        const msRaw = match[3] || '0';
        const ms = parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10);
        const time = min * 60 * 1000 + sec * 1000 + ms;
        const words = baseEnhanced ? shiftWords(baseEnhanced.words, time - firstTime) : undefined;

        rawTimedEntries.push({ time, text, words });
      }
    }

    // 阶段 2：应用全局 [offset:] 校正（结果下限夹紧到 0）。
    if (metadata.offset) {
      for (const entry of rawTimedEntries) {
        entry.time = Math.max(0, entry.time + metadata.offset);
        if (entry.words) entry.words = shiftWords(entry.words, metadata.offset);
      }
    }

    // 阶段 3：全曲预检是否启用跨语种空格拆分，随后按时间戳升序排列（保持同时间戳相对顺序）。
    const enableSpaceSplit = splitBilingual
      ? this._checkGlobalInlineSpaceFeature(
          rawTimedEntries.map((e) => e.text),
          isCreditLine
        )
      : false;
    rawTimedEntries.sort((a, b) => a.time - b.time);

    // 阶段 4：行内双语拆分与同时间戳容差内分段双语合并。
    const result: RawLyricLine[] = [];

    for (const entry of rawTimedEntries) {
      const { time, text, words } = entry;

      // 网易云等平台常以单独的 `//` 表示译文占位，直接跳过。
      if (text === '//') {
        continue;
      }

      const splitResult = splitBilingual
        ? this._splitInline(text, enableSpaceSplit, isCreditLine)
        : { original: text };
      const lineWords =
        words && splitResult.original
          ? splitResult.translation
            ? sliceWordsByLength(words, splitResult.original.length)
            : words
          : undefined;
      const currentItem: RawLyricLine = {
        time,
        text: splitResult.original,
        translation: splitResult.translation,
        ...(lineWords ? { words: lineWords } : {}),
      };
      const currentIsCredit =
        isCreditLine(currentItem.text) ||
        (currentItem.translation ? isCreditLine(currentItem.translation) : false);

      // 制作信息行不参与同时间戳双语合并，防止 `[00:00]作词：张三` 把同一时刻的第一句歌词
      // 吞并成 translation，进而导致上层过滤 credits 时丢失第一句歌词。
      if (currentIsCredit) {
        result.push(currentItem);
        continue;
      }

      // 仅向前回溯容差内最近的一条非制作信息行：允许跨越中间夹杂的制作信息，
      // 但遇到不可合并的非制作信息行（如 `合唱：`）时立即终止，避免跨行错误配对。
      let existingIndex = -1;
      for (let i = result.length - 1; i >= 0; i--) {
        const candidate = result[i];
        if (Math.abs(candidate.time - time) > timeToleranceMs) break;
        if (isCreditLine(candidate.text)) continue;
        if (
          (!candidate.text && currentItem.text) ||
          (candidate.text && !currentItem.text) ||
          isMergeableTranslationPair(candidate, currentItem)
        ) {
          existingIndex = i;
        }
        break;
      }

      if (existingIndex !== -1) {
        const existing = result[existingIndex];

        if (!existing.text && currentItem.text) {
          result[existingIndex] = currentItem;
          continue;
        }

        if (existing.text && !currentItem.text) {
          continue;
        }

        if (
          existing.text &&
          !existing.translation &&
          currentItem.text &&
          !currentItem.translation
        ) {
          if (existing.text !== currentItem.text) {
            existing.translation = currentItem.text;
          }
          continue;
        }
      }

      result.push(currentItem);
    }

    const finalLines = finalizeWordsTimeline(
      result.filter(
        (line) => line.text.length > 0 || (line.translation && line.translation.length > 0)
      )
    );

    return {
      metadata,
      lines: finalLines,
    };
  }

  /** 匹配行尾成对括号并校验开闭括号类型一致，避免多段括号或错配括号引发误拆与回溯。 */
  private static _matchBracket(text: string): { main: string; inner: string } | null {
    const match = text.match(this.BRACKET_REGEX);
    if (!match) return null;
    if (BRACKET_PAIRS.get(match[2]) !== match[4]) return null;
    const main = match[1].trim();
    const inner = match[3].trim();
    if (!main || !inner) return null;
    return { main, inner };
  }

  /**
   * 全曲预检：统计符合括号或跨语种空格跳变模型的有效行占比。
   * 仅当命中比例 >= 30% 时启用空格跳变拆分，避免在单语歌曲中把夹杂个别英文单词的句子误拆为双语。
   */
  private static _checkGlobalInlineSpaceFeature(
    texts: readonly string[],
    isCreditLine: (text: string) => boolean = NOOP_CREDIT_CHECK
  ): boolean {
    let validLines = 0;
    let matchedLines = 0;

    for (const text of texts) {
      if (!text || text === '//' || isCreditLine(text)) continue;
      validLines++;

      if (
        this._matchBracket(text) !== null ||
        this.WEST_TO_EAST_REGEX.test(text) ||
        this.EAST_TO_WEST_REGEX.test(text) ||
        this.KOREAN_JAPANESE_TO_HAN_REGEX.test(text) ||
        this.OTHER_SCRIPTS_REGEX.test(text) ||
        this.WEST_TO_OTHER_SCRIPTS_REGEX.test(text)
      ) {
        matchedLines++;
      }
    }

    return validLines > 0 && matchedLines / validLines >= 0.3;
  }

  /**
   * 单行行内双语拆分调度器。
   * 按置信度从高到低依次检查：显式分隔符（`\u2009` / `\t` / ` | `）→ 跨文字体系括号译文 → 空格语种跳变。
   */
  private static _splitInline(
    text: string,
    enableSpaceSplit: boolean,
    isCreditLine: (text: string) => boolean = NOOP_CREDIT_CHECK
  ): InlineSplitResult {
    if (!text) return { original: '' };

    // 制作信息行保持完整（如 `Publisher / 发行商：XXX`），交由调用方或过滤器处理。
    if (isCreditLine(text)) {
      return { original: text };
    }

    if (text.includes(' ')) {
      const parts = text.split(' ');
      return {
        original: parts[0].trim(),
        translation: parts.slice(1).join(' ').trim() || undefined,
      };
    }
    if (text.includes('\t')) {
      const parts = text.split('\t');
      return {
        original: parts[0].trim(),
        translation: parts.slice(1).join(' ').trim() || undefined,
      };
    }
    if (text.includes(' | ')) {
      const parts = text.split(' | ');
      return {
        original: parts[0].trim(),
        translation: parts.slice(1).join(' ').trim() || undefined,
      };
    }

    const bracketMatch = this._matchBracket(text);
    if (bracketMatch) {
      const { main, inner } = bracketMatch;
      // 仅当正文不含 CJK/假名/谚文而括号内包含时视为译文（如 `Believer (信徒)`），
      // 避免把 `爱错 (Leehom Wang)`、`Something (Live)` 等标注误拆为翻译。
      if (this.HAN_KANA_HANGUL_REGEX.test(inner) && !this.HAN_KANA_HANGUL_REGEX.test(main)) {
        return { original: main, translation: inner };
      }
      return { original: text };
    }

    if (enableSpaceSplit) {
      let match = text.match(this.WEST_TO_EAST_REGEX);
      if (match) return { original: match[1].trim(), translation: match[2].trim() };

      match = text.match(this.KOREAN_JAPANESE_TO_HAN_REGEX);
      if (match) return { original: match[1].trim(), translation: match[2].trim() };

      match = text.match(this.EAST_TO_WEST_REGEX);
      if (match) return { original: match[1].trim(), translation: match[2].trim() };

      match = text.match(this.OTHER_SCRIPTS_REGEX);
      if (match) return { original: match[1].trim(), translation: match[2].trim() };

      match = text.match(this.WEST_TO_OTHER_SCRIPTS_REGEX);
      if (match) return { original: match[1].trim(), translation: match[2].trim() };
    }

    return { original: text };
  }

  /**
   * 二分查找当前播放时刻 `currentTimeMs` 对应的激活歌词行下标。
   * 列表为空或尚未到达第一行时间时返回 `-1`。
   *
   * @param lines 按 `time` 升序排列的歌词行数组
   * @param currentTimeMs 当前播放位置（毫秒）
   */
  static getCurrentIndex(lines: readonly Pick<LyricLine, 'time'>[], currentTimeMs: number): number {
    if (!lines || lines.length === 0) return -1;
    if (!Number.isFinite(currentTimeMs) || currentTimeMs < lines[0].time) return -1;

    let low = 0;
    let high = lines.length - 1;
    let resultIndex = 0;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (lines[mid].time <= currentTimeMs) {
        resultIndex = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return resultIndex;
  }
}

/**
 * 将毫秒时间戳数组（如音频内嵌同步歌词 `[{ timestamp, text }]`）序列化为标准 LRC 文本。
 */
export function formatSyncLyricsToLrc(syncText: readonly SyncLyricItem[]): string {
  if (!Array.isArray(syncText) || syncText.length === 0) return '';

  return syncText
    .map((item) => {
      const ms = Math.round(Math.max(0, Number(item?.timestamp) || 0));
      const min = Math.floor(ms / 60000);
      const sec = Math.floor((ms % 60000) / 1000);
      const rest = ms % 1000;
      return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(rest).padStart(3, '0')}]${item?.text || ''}`;
    })
    .join('\n');
}

/**
 * 直接解析毫秒时间戳同步歌词数组，使其与 LRC 文本复用同一套行内双语拆分与容差合并逻辑。
 */
export function parseSyncLyrics(
  syncText: readonly SyncLyricItem[],
  optionsOrTolerance: number | ParseOptions = DEFAULT_TIME_TOLERANCE_MS
): ParsedLyrics {
  const lrcText = formatSyncLyricsToLrc(syncText);
  if (!lrcText) return { metadata: {}, lines: [] };
  return UniversalLyricParser.parse(lrcText, optionsOrTolerance);
}

export const parse: typeof UniversalLyricParser.parse =
  UniversalLyricParser.parse.bind(UniversalLyricParser);
export const getCurrentIndex: typeof UniversalLyricParser.getCurrentIndex =
  UniversalLyricParser.getCurrentIndex.bind(UniversalLyricParser);

export default UniversalLyricParser;
