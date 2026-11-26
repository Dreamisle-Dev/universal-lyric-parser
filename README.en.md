# universal-lyric-parser

Zero-dependency LRC parser with automatic bilingual splitting, fuzzy-timestamp merging, and enhanced word-level timing (`<mm:ss.xxx>`), used by [Dreamisle](https://github.com/Dreameisle-Dev/Dreamisle-electron) and reusable in other music players.

[中文](./README.md) | English

## Features

- **Standard LRC parsing**: Parses `[ti:]`, `[ar:]`, `[al:]`, `[by:]`, and `[offset:]` metadata tags, expands multi-timestamp lines, strips leading UTF-8 BOM, and skips `//` placeholder lines.
- **Inline bilingual splitting**:
  - Explicit delimiters: thin space (`\u2009`), tab (`\t`), and ` | `;
  - Cross-script bracket translations: splits `Believer (信徒)` while preserving same-script annotations such as `Something (Live)` or `爱错 (Leehom Wang)`;
  - Cross-script space jumps across Latin/Cyrillic/Greek, CJK, and Arabic/Thai/Devanagari/Hebrew scripts, gated by a 30% song-wide ratio to avoid splitting monolingual lyrics.
- **Same-timestamp bilingual merging**: Merges adjacent lines within `timeToleranceMs` (default `50ms`), while avoiding merges after trailing-colon speaker cues (`合唱：`) or already-finished word-timed lines.
- **Enhanced word-level LRC (`<mm:ss.xxx>`)**: Extracts word spans, shifts timestamps across repeated tags and `[offset:]`, slices word spans on inline bilingual split, estimates missing end times for trailing words, and computes per-word progress (`0..1`).
- **Optional credit-line hook**: Pass `options.isCreditLine` (for example from [lyrics-without-credits](https://github.com/Dreameisle-Dev/lyrics-without-credits)) to keep credit lines out of bilingual detection and merging.

## Requirements

- Node.js 20+ or a standard ESM runtime (verified on Node 20/22 and Electron 40).
- Zero runtime dependencies, no DOM dependency, no build step.

## Usage

Not published to npm yet. Add it as a Git submodule or clone the repository directly:

```bash
git submodule add https://github.com/Dreameisle-Dev/universal-lyric-parser.git packages/universal-lyric-parser
```

```js
import {
  parse,
  parseSyncLyrics,
  getCurrentIndex,
  computeWordProgress,
} from './packages/universal-lyric-parser/src/index.js';

const { metadata, lines } = parse(`
[ti:Example]
[00:01.00]<00:01.00>Hello <00:01.50>world<00:02.00>
[00:01.00]你好世界
`);

const activeIndex = getCurrentIndex(lines, 1250); // 0
const progress = computeWordProgress(lines[0].words[0], 1250); // 0.5

const syncParsed = parseSyncLyrics([
  { timestamp: 1000, text: 'Believer (信徒)' },
]);
```

TypeScript declarations are available in [types/index.d.ts](./types/index.d.ts).

## Scope & Limitations

- **No built-in credit rules**: Pass `options.isCreditLine` (e.g. from [lyrics-without-credits](https://github.com/Dreameisle-Dev/lyrics-without-credits)) if you want credit-aware parsing and filtering.
- **No encoding detection or plain-text static fallback**: Decode `.lrc` buffers to UTF-8 strings first; inputs without `[mm:ss]` timestamps return empty `lines`.
- **No DOM / rendering code**: Pure parsing and timing calculations only.

## Testing & Contributing

```bash
npm test
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## License

[MIT](./LICENSE)
