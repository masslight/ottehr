const MAX_LOOP_PHRASE_WORDS = 3;
const MIN_LOOP_REPEATS = 10;

export const TRANSCRIPT_LOOP_NOTE = '[Transcript stopped here: the transcription repeated itself and was cut off.]';

const LINE_PREFIX = /^\s*[[(]?\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?[\])]?\s*[-–]?\s*(?:[A-Za-z][\w ]{0,20}:\s*)?/;
const REPEATED_PHRASE = new RegExp(
  `((?:\\b[\\w'-]+[.,!?]?\\s+){1,${MAX_LOOP_PHRASE_WORDS}}?)\\1{${MIN_LOOP_REPEATS - 1},}`
);

const lineSpeech = (line: string): string => line.replace(LINE_PREFIX, '').trim().toLowerCase();

function findRepeatedLines(lines: string[]): number {
  let runStart = 0;
  for (let i = 1; i < lines.length; i++) {
    if (lineSpeech(lines[i]) !== lineSpeech(lines[runStart]) || !lineSpeech(lines[i])) runStart = i;
    else if (i - runStart + 1 >= MIN_LOOP_REPEATS) return runStart;
  }
  return -1;
}

export interface GuardedTranscript {
  transcript: string;
  looped: boolean;
}

export function removeTranscriptLoop(transcript: string): GuardedTranscript {
  const lines = transcript.split('\n');
  const lineLoop = findRepeatedLines(lines);
  if (lineLoop >= 0) {
    return { transcript: [...lines.slice(0, lineLoop + 1), TRANSCRIPT_LOOP_NOTE].join('\n'), looped: true };
  }
  const phraseLoop = REPEATED_PHRASE.exec(transcript);
  if (phraseLoop) {
    const kept = transcript.slice(0, phraseLoop.index) + phraseLoop[1].trimEnd();
    return { transcript: `${kept}\n${TRANSCRIPT_LOOP_NOTE}`, looped: true };
  }
  return { transcript, looped: false };
}

export const withoutLeadingTime = (transcript: string): string => transcript.replace(LINE_PREFIX, '').trim();
