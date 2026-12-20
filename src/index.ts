/**
 * universal-lyric-parser 公开入口。
 *
 * 同时提供类风格默认导出（`UniversalLyricParser`）与函数式具名导出，
 * 并统一导出增强型逐字时间戳解析与进度计算工具函数。
 */

import UniversalLyricParser, {
  type LyricLine,
  type LyricMetadata,
  type ParseOptions,
  type ParsedLyrics,
  type SyncLyricItem,
  formatSyncLyricsToLrc,
  getCurrentIndex,
  parse,
  parseSyncLyrics,
} from './parser.js';
import {
  type LyricWord,
  type RawLyricWord,
  computeWordProgress,
  finalizeWordsTimeline,
  hasWordTimestamps,
  parseEnhancedWords,
  shiftWords,
  sliceWordsByLength,
  stripWordTimestamps,
} from './words.js';

export type {
  LyricWord,
  RawLyricWord,
  LyricLine,
  LyricMetadata,
  ParsedLyrics,
  SyncLyricItem,
  ParseOptions,
};

export {
  UniversalLyricParser,
  parse,
  parseSyncLyrics,
  formatSyncLyricsToLrc,
  getCurrentIndex,
  hasWordTimestamps,
  stripWordTimestamps,
  parseEnhancedWords,
  shiftWords,
  sliceWordsByLength,
  finalizeWordsTimeline,
  computeWordProgress,
};

export default UniversalLyricParser;
