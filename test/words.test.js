import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWordProgress,
  finalizeWordsTimeline,
  hasWordTimestamps,
  parse,
  parseEnhancedWords,
  shiftWords,
  sliceWordsByLength,
  stripWordTimestamps,
} from '../dist/index.js';

test('detects and strips enhanced word timestamps', () => {
  const raw = '<00:01.00>素<00:01.20>胚<00:01.50>勾勒';
  assert.equal(hasWordTimestamps(raw), true);
  assert.equal(hasWordTimestamps('普通歌词'), false);
  assert.equal(stripWordTimestamps(raw), '素胚勾勒');
});

test('parses enhanced word timestamps and preserves trailing endTime or estimates last word', () => {
  const lrc = [
    '[00:01.00]<00:01.00>素<00:01.30>胚<00:01.60>勾<00:01.90>勒<00:02.20>',
    '[00:03.00]<00:03.00>青<00:03.40>花',
    '[00:03.60]下一句',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.equal(lines[0].text, '素胚勾勒');
  assert.deepEqual(lines[0].words, [
    { time: 1000, endTime: 1300, text: '素' },
    { time: 1300, endTime: 1600, text: '胚' },
    { time: 1600, endTime: 1900, text: '勾' },
    { time: 1900, endTime: 2200, text: '勒' },
  ]);

  // Second line's last word has no explicit endTime -> clamped by nextLine.time (3600)
  assert.equal(lines[1].text, '青花');
  assert.deepEqual(lines[1].words, [
    { time: 3000, endTime: 3400, text: '青' },
    { time: 3400, endTime: 3600, text: '花' },
  ]);
});

test('shifts words across repeated timestamps and offset, and slices words on inline bilingual split', () => {
  const lrc = [
    '[offset:200]',
    '[00:01.00][00:10.00]<00:01.00>Hello <00:01.50>world<00:02.00> | 你好世界',
  ].join('\n');

  const { lines } = parse(lrc);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].time, 1200);
  assert.equal(lines[0].text, 'Hello world');
  assert.equal(lines[0].translation, '你好世界');
  assert.deepEqual(lines[0].words, [
    { time: 1200, endTime: 1700, text: 'Hello ' },
    { time: 1700, endTime: 2200, text: 'world' },
  ]);

  assert.equal(lines[1].time, 10200);
  assert.deepEqual(lines[1].words, [
    { time: 10200, endTime: 10700, text: 'Hello ' },
    { time: 10700, endTime: 11200, text: 'world' },
  ]);
});

test('word helpers compute progress and handle direct calls cleanly', () => {
  const parsed = parseEnhancedWords('<00:01.00>One <00:02.00>Two', 1000);
  assert.equal(parsed.text, 'One Two');
  assert.equal(parsed.words.length, 2);

  const shifted = shiftWords(parsed.words, -500);
  assert.equal(shifted[0].time, 500);
  assert.equal(shifted[1].time, 1500);

  const sliced = sliceWordsByLength(parsed.words, 3);
  assert.deepEqual(sliced, [{ time: 1000, endTime: 2000, text: 'One' }]);

  const finalized = finalizeWordsTimeline([{ time: 1000, words: parsed.words }]);
  assert.equal(finalized[0].words[1].endTime, 2720);

  const word = { time: 1000, endTime: 2000 };
  assert.equal(computeWordProgress(word, 500), 0);
  assert.equal(computeWordProgress(word, 1000), 0);
  assert.equal(computeWordProgress(word, 1500), 0.5);
  assert.equal(computeWordProgress(word, 2000), 1);
  assert.equal(computeWordProgress(word, 3000), 1);
  assert.equal(computeWordProgress({ time: 1000, endTime: 1000 }, 1000), 0);
  assert.equal(computeWordProgress(null, 1000), 0);
});

test('trims pure-whitespace leading and trailing tokens so words.join matches plainText invariant', () => {
  const samples = [
    '   <00:01.00>  Hello<00:02.00> world<00:03.00>   ',
    '<00:01.00> <00:01.20>  Alpha <00:02.00>Beta <00:02.50>   <00:03.00>',
    '<00:01.00>Hello <00:02.00>   ',
    '<00:01.1234>Four<00:02.5678>Digits',
  ];

  for (const raw of samples) {
    const parsed = parseEnhancedWords(raw, 1000);
    assert.ok(parsed.words && parsed.words.length > 0);
    assert.equal(
      parsed.words.map((w) => w.text).join(''),
      parsed.text,
      `Invariant broken for ${JSON.stringify(raw)}`
    );
  }

  const blank = parseEnhancedWords('   <00:01.00>   <00:02.00>  ', 1000);
  assert.deepEqual(blank, { text: '', words: undefined });
});

test('does not stretch previous word endTime across timed inter-word whitespace pauses', () => {
  const lrc = '[00:10.00]<00:10.00>Wait<00:10.40> <00:13.40>for <00:13.80>me<00:14.20>';
  const { lines } = parse(lrc);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Wait for me');
  assert.deepEqual(lines[0].words, [
    { time: 10000, endTime: 10400, text: 'Wait ' },
    { time: 13400, endTime: 13800, text: 'for ' },
    { time: 13800, endTime: 14200, text: 'me' },
  ]);
  assert.equal(lines[0].words.map((w) => w.text).join(''), lines[0].text);
});
