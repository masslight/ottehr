const MAX_LOOP_PHRASE_WORDS = 20;
const MAX_LOOP_PERIOD_LINES = 6;
const MAX_LOOP_UNIT_CHARS = 20;
const MIN_LOOP_REPEATS = 20;
const MIN_SINGLE_CHARACTER_LOOP_CHARS = 200;

export const TRANSCRIPT_LOOP_NOTE = '[Repeated text removed.]';

const TIME = String.raw`[\[(]?\d{1,3}:\d{2}(?::\d{2})?(?:\.\d+)?[\])]?\s*[-–]?\s*`;
const TIME_PREFIX = new RegExp(String.raw`^\s*(?:${TIME})*`, 'u');
const SPEAKER_PREFIX = /^\p{L}[\p{L}\p{N}_ ]{0,20}:\s*/u;
const TIME_FRAGMENT = /^\s*[[(]?\d{1,3}(?::\d{0,2})?\s*$/;
const TIME_TOKEN = /[[(]?\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?[\])]?/gu;
const LIST_MARKER = /^\s*(?:\d+[.)]|[-*•])\s+/u;
const REPEATED_PHRASE = new RegExp(
  String.raw`(?<!\S)(\S+(?:[ \t]+\S+){0,${MAX_LOOP_PHRASE_WORDS - 1}}?)(?:\s+\1){${MIN_LOOP_REPEATS - 1},}(?!\S)[ \t]*`,
  'giu'
);
const REPEATED_CHARS = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(\S{1,${MAX_LOOP_UNIT_CHARS}}?)\1{${
    MIN_LOOP_REPEATS - 1
  },}[\p{L}\p{N}]{0,${MAX_LOOP_UNIT_CHARS}}(?![\p{L}\p{N}])[ \t]*`,
  'gu'
);
const NOT_SPEECH_PREFIX = /^[\s\d:.,[\]()<>\-–—]*(?:[^:\n]{1,40}:\s+)?/u;

const hasLetter = (text: string): boolean => /\p{L}/u.test(text);

const withoutTime = (line: string): string => line.replace(/\*+/g, '').replace(TIME_PREFIX, '').trim();
const lineText = (line: string): string => withoutTime(line).replace(SPEAKER_PREFIX, '').trim();
const lineKey = (line: string): string => {
  const bare = line
    .replace(/\*+/g, '')
    .replace(LIST_MARKER, '')
    .replace(TIME_TOKEN, '')
    .replace(/[[(]\s*[\])]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (bare.replace(SPEAKER_PREFIX, '').trim() || bare).toLowerCase();
};

const startsWithFragment = (copy: string, fragment: string): boolean =>
  fragment !== '' && copy.toLowerCase().startsWith(fragment.toLowerCase());

const isCutOffCopy = (line: string, copy: string): boolean =>
  TIME_FRAGMENT.test(line) ||
  startsWithFragment(withoutTime(copy), withoutTime(line)) ||
  startsWithFragment(lineText(copy), lineText(line));

function collapseRepeatedLines(lines: string[]): string[] {
  const keys = lines.map(lineKey);
  const spoken = lines.flatMap((_line, index) => (keys[index] ? [index] : []));
  const sameBlock = (a: number, b: number, period: number): boolean => {
    for (let k = 0; k < period; k++) if (keys[spoken[a + k]] !== keys[spoken[b + k]]) return false;
    return true;
  };

  const kept: string[] = [];
  const keep = (from: number, to: number): void => {
    for (let index = from; index < to; index++) kept.push(lines[index]);
  };
  let copiedUpTo = 0;
  for (let start = 0; start < spoken.length; start++) {
    for (let period = 1; period <= MAX_LOOP_PERIOD_LINES; period++) {
      let repeats = 1;
      while (start + (repeats + 1) * period <= spoken.length && sameBlock(start, start + repeats * period, period)) {
        repeats++;
      }
      if (repeats < MIN_LOOP_REPEATS) continue;
      let loopEnd = start + repeats * period - 1;
      for (let k = 0; k < period - 1 && loopEnd + 1 < spoken.length; k++) {
        if (keys[spoken[loopEnd + 1]] !== keys[spoken[start + k]]) break;
        loopEnd++;
      }
      const lastCopies = spoken.slice(Math.max(start, loopEnd + 1 - 2 * period), loopEnd + 1);
      if (
        loopEnd + 2 === spoken.length &&
        lastCopies.some((copy) => isCutOffCopy(lines[spoken[loopEnd + 1]], lines[copy]))
      ) {
        loopEnd++;
      }
      keep(copiedUpTo, spoken[start + period - 1] + 1);
      kept.push(TRANSCRIPT_LOOP_NOTE);
      copiedUpTo = spoken[loopEnd] + 1;
      start = loopEnd;
      break;
    }
  }
  keep(copiedUpTo, lines.length);
  return kept;
}

function collapseRepeatedRuns(text: string, pattern: RegExp, isLoop: (match: RegExpMatchArray) => boolean): string {
  let output = '';
  let copiedUpTo = 0;
  for (const match of text.matchAll(pattern)) {
    const unit = match[1];
    if (!isLoop(match)) continue;
    let end = match.index + match[0].length;
    const rest = text.slice(end).trim();
    if (rest && !rest.includes('\n') && unit.toLowerCase().startsWith(rest.toLowerCase())) end = text.length;
    const separator = end < text.length && text[end] !== '\n' ? ' ' : '';
    output += `${text.slice(copiedUpTo, match.index)}${unit} ${TRANSCRIPT_LOOP_NOTE}${separator}`;
    copiedUpTo = end;
  }
  return output + text.slice(copiedUpTo);
}

export interface GuardedTranscript {
  transcript: string;
  looped: boolean;
}

export function removeTranscriptLoop(transcript: string): GuardedTranscript {
  const withoutLineLoops = collapseRepeatedLines(transcript.split('\n')).join('\n');
  const withoutPhraseLoops = collapseRepeatedRuns(withoutLineLoops, REPEATED_PHRASE, ([, unit]) => hasLetter(unit));
  const collapsedText = collapseRepeatedRuns(
    withoutPhraseLoops,
    REPEATED_CHARS,
    ([run, unit]) => hasLetter(unit) && (unit.length > 1 || run.length >= MIN_SINGLE_CHARACTER_LOOP_CHARS)
  );
  return collapsedText === transcript
    ? { transcript, looped: false }
    : { transcript: collapsedText.trimEnd(), looped: true };
}

export function transcriptIsOnly(transcript: string, word: string): boolean {
  const tokens = transcript
    .split('\n')
    .flatMap((line) => line.replace(/[*`]+/g, '').replace(NOT_SPEECH_PREFIX, '').split(/\s+/))
    .map((token) => token.replace(/^["'[(]+|["')\].!]+$/g, ''))
    .filter(Boolean);
  const last = tokens.length - 1;
  return (
    tokens.includes(word) &&
    tokens.every((token, index) => token === word || (index === last && token.length >= 4 && word.startsWith(token)))
  );
}
