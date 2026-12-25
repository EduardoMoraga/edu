import { describe, expect, it } from 'vitest';
import { stripHiddenInstructionChars } from './guidance.js';

describe('stripHiddenInstructionChars', () => {
  it('keeps one ZWNJ or ZWJ inside a real word or emoji sequence', () => {
    const persian = 'می\u200Cخواهم';
    const indic = 'हिन्\u200Cदी';
    const emoji = '👨\u200D💻';
    const family = '👨\u200D👩\u200D👧';
    expect(stripHiddenInstructionChars(persian)).toBe(persian);
    expect(stripHiddenInstructionChars(indic)).toBe(indic);
    expect(stripHiddenInstructionChars(emoji)).toBe(emoji);
    expect(stripHiddenInstructionChars(family)).toBe(family);
  });

  it('drops a run of two or more ZWNJ or ZWJ characters and keeps the letters around it', () => {
    expect(stripHiddenInstructionChars('a\u200C\u200Cb')).toBe('ab');
    expect(stripHiddenInstructionChars('a\u200D\u200Db')).toBe('ab');
    expect(stripHiddenInstructionChars('a\u200C\u200D\u200Cb')).toBe('ab');
    expect(stripHiddenInstructionChars('\u200C\u200Ckeep\u200D\u200D')).toBe('keep');
    expect(stripHiddenInstructionChars('می\u200C\u200Cخواهم')).toBe('میخواهم');
  });

  it('strips soft hyphen and Hangul fillers', () => {
    const fillers = '\u00AD\u115F\u1160\u3164\uFFA0';
    expect(stripHiddenInstructionChars(`see${fillers}me`)).toBe('seeme');
    expect(stripHiddenInstructionChars(fillers)).toBe('');
  });

  it('still strips bidi, tags, and invisible operators around a legitimate joiner', () => {
    const legit = 'می\u200Cخواهم 👨\u200D💻';
    const smuggled = `${legit}\u00AD\u061C\u202E\u2061\u{E0001}\u{E0100}`;
    expect(stripHiddenInstructionChars(smuggled)).toBe(legit);
  });
});
