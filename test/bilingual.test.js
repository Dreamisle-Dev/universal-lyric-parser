import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../dist/index.js';

test('splits explicit inline delimiters (thin space, tab, pipe)', () => {
  const lrc = [
    '[00:01.00]Hello world\u2009你好世界',
    '[00:02.00]Good morning\t早上好',
    '[00:03.00]Good night | 晚安',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.deepEqual(lines, [
    { time: 1000, text: 'Hello world', translation: '你好世界' },
    { time: 2000, text: 'Good morning', translation: '早上好' },
    { time: 3000, text: 'Good night', translation: '晚安' },
  ]);
});

test('splits cross-script bracket translations but preserves same-script annotations', () => {
  const lrc = [
    '[00:01.00]Believer (信徒)',
    '[00:02.00]爱错 (Leehom Wang)',
    '[00:03.00]Something (Live)',
    '[00:04.00]孤勇者（合唱版）',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.equal(lines[0].text, 'Believer');
  assert.equal(lines[0].translation, '信徒');
  assert.equal(lines[1].text, '爱错 (Leehom Wang)');
  assert.equal(lines[1].translation, undefined);
  assert.equal(lines[2].text, 'Something (Live)');
  assert.equal(lines[2].translation, undefined);
  assert.equal(lines[3].text, '孤勇者（合唱版）');
  assert.equal(lines[3].translation, undefined);
});

test('enables cross-script space splitting only when global match ratio reaches 30%', () => {
  const bilingualLrc = [
    '[00:01.00]You were the shadow to my light 你是我光芒里的阴影',
    '[00:02.00]Did you feel us 你感受到我们了吗',
    '[00:03.00]Another star 另一颗星辰',
    '[00:04.00]さよなら 再见',
  ].join('\n');

  const bilingual = parse(bilingualLrc);
  assert.deepEqual(bilingual.lines, [
    { time: 1000, text: 'You were the shadow to my light', translation: '你是我光芒里的阴影' },
    { time: 2000, text: 'Did you feel us', translation: '你感受到我们了吗' },
    { time: 3000, text: 'Another star', translation: '另一颗星辰' },
    { time: 4000, text: 'さよなら', translation: '再见' },
  ]);

  // Monolingual Chinese song with one incidental English phrase (< 30%): must NOT split
  const monoLrc = [
    '[00:01.00]今天天气很好',
    '[00:02.00]我们去海边走走',
    '[00:03.00]微风吹过耳边',
    '[00:04.00]晚霞染红天空',
    '[00:05.00]一起说声 good night',
  ].join('\n');

  const mono = parse(monoLrc);
  assert.equal(mono.lines[4].text, '一起说声 good night');
  assert.equal(mono.lines[4].translation, undefined);
});

test('merges same-timestamp bilingual lines while guarding speaker cues and finished word lines', () => {
  const lrc = [
    '[00:00.00]合唱：',
    '[00:00.00]第一句正文歌词',
    '[00:05.00]<00:05.00>前<00:05.01>句<00:05.02>',
    '[00:05.04]紧接着的下一句',
    '[00:10.00]Hello again',
    '[00:10.03]再次你好',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.equal(lines.length, 5);
  assert.equal(lines[0].text, '合唱：');
  assert.equal(lines[0].translation, undefined);
  assert.equal(lines[1].text, '第一句正文歌词');
  assert.equal(lines[1].translation, undefined);
  assert.equal(lines[2].text, '前句');
  assert.equal(lines[2].translation, undefined);
  assert.equal(lines[3].text, '紧接着的下一句');
  assert.equal(lines[4].text, 'Hello again');
  assert.equal(lines[4].translation, '再次你好');
});

test('isCreditLine hook prevents credit lines from merging with or splitting into lyrics', () => {
  const isCreditLine = (text) => typeof text === 'string' && /^(?:作词：|Publisher)/.test(text);
  const lrc = [
    '[00:00.00]作词：张三',
    '[00:00.00]第一句真实歌词',
    '[00:00.00]First real lyric',
    '[00:01.00]Publisher / 发行商：示例唱片',
  ].join('\n');

  const { lines } = parse(lrc, { isCreditLine });
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { time: 0, text: '作词：张三', translation: undefined });
  assert.deepEqual(lines[1], {
    time: 0,
    text: '第一句真实歌词',
    translation: 'First real lyric',
  });
  assert.deepEqual(lines[2], {
    time: 1000,
    text: 'Publisher / 发行商：示例唱片',
    translation: undefined,
  });
});

test('splitBilingual: false skips inline splitting while preserving metadata, offset, words, and isCreditLine', () => {
  const lrc = [
    '[ti:Track]',
    '[offset:100]',
    '[00:01.00]<00:01.00>Hello <00:01.50>world | 你好世界',
    '[00:02.00]Believer (信徒)',
    '[00:03.00]Love 爱',
    '[00:04.00]Yes 是',
  ].join('\n');

  const result = parse(lrc, { splitBilingual: false });
  assert.deepEqual(result.metadata, { title: 'Track', offset: 100 });
  assert.equal(result.lines.length, 4);
  assert.equal(result.lines[0].time, 1100);
  assert.equal(result.lines[0].text, 'Hello world | 你好世界');
  assert.equal(result.lines[0].translation, undefined);
  assert.ok(Array.isArray(result.lines[0].words) && result.lines[0].words.length === 2);
  assert.equal(result.lines[1].text, 'Believer (信徒)');
  assert.equal(result.lines[1].translation, undefined);
  assert.equal(result.lines[2].text, 'Love 爱');
  assert.equal(result.lines[2].translation, undefined);
  assert.equal(result.lines[3].text, 'Yes 是');
  assert.equal(result.lines[3].translation, undefined);
});

test('handles multi-bracket lines, rejects mismatched brackets, and avoids ReDoS backtracking', () => {
  const lrc = [
    '[00:01.00]Hello (feat. A) (你好)',
    '[00:02.00]Hello (你好】',
    '[00:03.00]Hello (feat. A) (Live)',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.deepEqual(lines, [
    { time: 1000, text: 'Hello (feat. A)', translation: '你好' },
    { time: 2000, text: 'Hello (你好】', translation: undefined },
    { time: 3000, text: 'Hello (feat. A) (Live)', translation: undefined },
  ]);

  const start = performance.now();
  const huge = `[00:01.00]${'a '.repeat(25000)}(unclosed`;
  const parsedHuge = parse(huge);
  const elapsed = performance.now() - start;
  assert.equal(parsedHuge.lines.length, 1);
  assert.ok(elapsed < 500, `Expected linear-time parsing, took ${elapsed.toFixed(1)}ms`);
});

test('splits 1-character cross-script translations in space-split mode', () => {
  const lrc = [
    '[00:01.00]Love 爱',
    '[00:02.00]Yes 是',
    '[00:03.00]爱 I',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.deepEqual(lines, [
    { time: 1000, text: 'Love', translation: '爱' },
    { time: 2000, text: 'Yes', translation: '是' },
    { time: 3000, text: '爱', translation: 'I' },
  ]);
});
