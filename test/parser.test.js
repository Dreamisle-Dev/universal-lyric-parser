import test from 'node:test';
import assert from 'node:assert/strict';
import UniversalLyricParser, {
  formatSyncLyricsToLrc,
  getCurrentIndex,
  parse,
  parseSyncLyrics,
} from '../src/index.js';

test('parses metadata tags, BOM, multiple timestamps per line, and offset adjustment', () => {
  const lrc = [
    '\ufeff[ti:青花瓷]',
    '[ar:周杰伦]',
    '[al:我很忙]',
    '[by:Dreamisle]',
    '[offset:-500]',
    '[00:01.00][01:02.50]素胚勾勒出青花笔锋浓转淡',
    '[00:00.20]开场极早行',
    '[00:03.00]//',
  ].join('\n');

  const result = parse(lrc);
  assert.deepEqual(result.metadata, {
    title: '青花瓷',
    artist: '周杰伦',
    album: '我很忙',
    by: 'Dreamisle',
    offset: -500,
  });
  assert.deepEqual(result.lines, [
    { time: 0, text: '开场极早行', translation: undefined },
    { time: 500, text: '素胚勾勒出青花笔锋浓转淡', translation: undefined },
    { time: 62000, text: '素胚勾勒出青花笔锋浓转淡', translation: undefined },
  ]);
});

test('returns empty result for invalid or empty inputs', () => {
  assert.deepEqual(parse(''), { metadata: {}, lines: [] });
  assert.deepEqual(parse(null), { metadata: {}, lines: [] });
  assert.deepEqual(parse(undefined), { metadata: {}, lines: [] });
  assert.deepEqual(parseSyncLyrics([]), { metadata: {}, lines: [] });
  assert.equal(formatSyncLyricsToLrc([]), '');
});

test('getCurrentIndex locates active line via binary search across boundary times', () => {
  const lines = [
    { time: 1000, text: 'A' },
    { time: 3000, text: 'B' },
    { time: 6000, text: 'C' },
  ];

  assert.equal(getCurrentIndex([], 1000), -1);
  assert.equal(getCurrentIndex(lines, 0), -1);
  assert.equal(getCurrentIndex(lines, 999), -1);
  assert.equal(getCurrentIndex(lines, 1000), 0);
  assert.equal(getCurrentIndex(lines, 2999), 0);
  assert.equal(getCurrentIndex(lines, 3000), 1);
  assert.equal(getCurrentIndex(lines, 6000), 2);
  assert.equal(getCurrentIndex(lines, 99999), 2);
  assert.equal(UniversalLyricParser.getCurrentIndex(lines, 3500), 1);
});

test('parseSyncLyrics converts millisecond sync arrays and supports bilingual merging', () => {
  const result = parseSyncLyrics([
    { timestamp: 1200, text: 'Hello world' },
    { timestamp: 1220, text: '你好世界' },
    { timestamp: 5000, text: 'Believer (信徒)' },
  ]);

  assert.deepEqual(result.lines, [
    { time: 1200, text: 'Hello world', translation: '你好世界' },
    { time: 5000, text: 'Believer', translation: '信徒' },
  ]);
});

test('supports both numeric tolerance and options object as second argument', () => {
  const lrc = '[00:01.00]Hello\n[00:01.08]你好';

  const strict = parse(lrc, 50);
  assert.equal(strict.lines.length, 2);

  const looseNum = parse(lrc, 100);
  assert.equal(looseNum.lines.length, 1);
  assert.equal(looseNum.lines[0].translation, '你好');

  const looseObj = parse(lrc, { timeToleranceMs: 100 });
  assert.equal(looseObj.lines.length, 1);
  assert.equal(looseObj.lines[0].translation, '你好');
});
