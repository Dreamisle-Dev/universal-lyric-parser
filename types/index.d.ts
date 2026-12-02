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

export declare class UniversalLyricParser {
  static TIME_REGEX: RegExp;
  static WORD_TIME_REGEX: RegExp;
  static META_TAG_REGEX: RegExp;
  static BRACKET_REGEX: RegExp;
  static HAN_KANA_HANGUL_REGEX: RegExp;
  static WEST_TO_EAST_REGEX: RegExp;
  static EAST_TO_WEST_REGEX: RegExp;
  static KOREAN_JAPANESE_TO_HAN_REGEX: RegExp;
  static OTHER_SCRIPTS_REGEX: RegExp;
  static WEST_TO_OTHER_SCRIPTS_REGEX: RegExp;

  static parse(lrcContent: string, optionsOrTolerance?: number | ParseOptions): ParsedLyrics;
  static getCurrentIndex(lines: readonly Pick<LyricLine, 'time'>[], currentTimeMs: number): number;
}

export declare function parse(
  lrcContent: string,
  optionsOrTolerance?: number | ParseOptions
): ParsedLyrics;

export declare function formatSyncLyricsToLrc(syncText: readonly SyncLyricItem[]): string;

export declare function parseSyncLyrics(
  syncText: readonly SyncLyricItem[],
  optionsOrTolerance?: number | ParseOptions
): ParsedLyrics;

export declare function getCurrentIndex(
  lines: readonly Pick<LyricLine, 'time'>[],
  currentTimeMs: number
): number;

export declare function hasWordTimestamps(rawText: string): boolean;

export declare function stripWordTimestamps(rawText: string): string;

export declare function parseEnhancedWords(
  rawText: string,
  lineStartTimeMs: number
): { text: string; words: RawLyricWord[] | undefined };

export declare function shiftWords(
  words: readonly RawLyricWord[] | undefined,
  deltaMs: number
): RawLyricWord[] | undefined;

export declare function sliceWordsByLength(
  words: readonly RawLyricWord[] | undefined,
  targetLength: number
): RawLyricWord[] | undefined;

export declare function finalizeWordsTimeline<
  T extends { time: number; words?: RawLyricWord[] },
>(lines: T[]): Array<Omit<T, 'words'> & { words?: LyricWord[] }>;

export declare function computeWordProgress(
  word: Pick<LyricWord, 'time' | 'endTime'> | null | undefined,
  timeMs: number
): number;

export default UniversalLyricParser;
