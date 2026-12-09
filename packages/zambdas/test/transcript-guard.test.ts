import { describe, expect, it } from 'vitest';
import { removeTranscriptLoop, TRANSCRIPT_LOOP_NOTE, transcriptIsOnly } from '../src/shared/transcript-guard';

const speaker = (i: number): string => (i % 2 ? 'Patient' : 'Provider');
const time = (i: number): string => `${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}`;

describe('removeTranscriptLoop', () => {
  it('leaves a normal transcript alone', () => {
    const transcript = '0:01 Provider: How are you?\n0:03 Patient: Okay. Uh-huh. Uh-huh.\n0:05 Provider: Good.';
    expect(removeTranscriptLoop(transcript)).toEqual({ transcript, looped: false });
  });

  it('keeps short runs of repeats that are real speech', () => {
    const okays = Array.from({ length: 12 }, (_, i) => `0:${String(i).padStart(2, '0')} ${speaker(i)}: Okay.`);
    const transcript = [...okays, `0:20 Patient: ${'No, '.repeat(12)}no.`].join('\n');
    expect(removeTranscriptLoop(transcript)).toEqual({ transcript, looped: false });
  });

  it('collapses a phrase repeated within a line to one copy', () => {
    const transcript = `4:15 Patient: It started yesterday.\n4:19 Provider: ${'Uh-huh. '.repeat(16000)}`;
    expect(removeTranscriptLoop(transcript)).toEqual({
      transcript: `4:15 Patient: It started yesterday.\n4:19 Provider: Uh-huh. ${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('drops a copy the output limit cut off after a phrase loop', () => {
    const result = removeTranscriptLoop(`4:19 Provider: ${'Uh-huh. '.repeat(30)}Uh-h`);
    expect(result.transcript).toBe(`4:19 Provider: Uh-huh. ${TRANSCRIPT_LOOP_NOTE}`);
  });

  it('keeps the rest of the line after a repeated phrase on that line', () => {
    const transcript = `2:01 Patient: ${'Ow '.repeat(25)}it hurts.\n2:05 Provider: Where exactly?`;
    expect(removeTranscriptLoop(transcript)).toEqual({
      transcript: `2:01 Patient: Ow ${TRANSCRIPT_LOOP_NOTE} it hurts.\n2:05 Provider: Where exactly?`,
      looped: true,
    });
  });

  it.each([
    { loop: 'a bracketed token', phrase: '[inaudible]' },
    { loop: 'a four-word sentence', phrase: 'I do not know.' },
    { loop: 'an eight-word sentence', phrase: 'I have had this pain since last week.' },
    { loop: 'a Spanish phrase', phrase: 'Está bien.' },
    { loop: 'a trailing ellipsis', phrase: 'Okay...' },
    { loop: 'a curly apostrophe', phrase: 'I don’t know.' },
    { loop: 'a stage direction', phrase: '*coughs*' },
    {
      loop: 'a seventeen-word sentence',
      phrase: 'I have had this pain in my lower back since last week and it is getting worse.',
    },
  ])('collapses $loop repeated within a line', ({ phrase }) => {
    expect(removeTranscriptLoop(`0:10 Patient: ${`${phrase} `.repeat(50)}`)).toEqual({
      transcript: `0:10 Patient: ${phrase} ${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('collapses a phrase loop whose case varies', () => {
    expect(removeTranscriptLoop(`0:10 Patient: ${'Okay. okay. OKAY. '.repeat(8)}`)).toEqual({
      transcript: `0:10 Patient: Okay. ${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('collapses a loop with no spaces', () => {
    expect(removeTranscriptLoop(`0:10 Patient: ${'ha'.repeat(100000)}`)).toEqual({
      transcript: `0:10 Patient: ha ${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('drops a copy the output limit cut off after a loop with no spaces', () => {
    expect(removeTranscriptLoop(`0:10 Patient: ${'ha'.repeat(100)}h`).transcript).toBe(
      `0:10 Patient: ha ${TRANSCRIPT_LOOP_NOTE}`
    );
  });

  it.each([
    'Aaaaaaaaaaaaaaaaaaaaaaaaaaah that hurts.',
    'Owwwwwwwwwwwwwwwwwwwwwwwwww!',
    'AAAAAAAAAAAAAAAAAAAAAAAAAAH that hurts.',
    'Mmmmmmmmmmmmmmmmmmmmmmmmmm, okay.',
    'Ow-wwwwwwwwwwwwwwwwwwwwwwwww.',
  ])('leaves the drawn-out word in %j alone', (words) => {
    const transcript = `0:10 Patient: ${words}`;
    expect(removeTranscriptLoop(transcript)).toEqual({ transcript, looped: false });
  });

  it('leaves a long run of punctuation alone', () => {
    const transcript = `0:10 Provider: Plan\n${'-'.repeat(60)}\n0:12 Provider: Ice and rest.`;
    expect(removeTranscriptLoop(transcript)).toEqual({ transcript, looped: false });
  });

  it('collapses repeated lines to one, ignoring their times and speakers', () => {
    const repeats = Array.from({ length: 24 }, (_, i) => `4:${20 + i} ${speaker(i)}: Uh-huh.`);
    expect(removeTranscriptLoop(['4:15 Patient: It started yesterday.', ...repeats].join('\n'))).toEqual({
      transcript: `4:15 Patient: It started yesterday.\n4:20 Provider: Uh-huh.\n${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it.each([
    {
      layout: 'a blank line between turns',
      opening: '4:15 Patient: It started yesterday.\n',
      line: (i: number) => `\n${time(260 + i)} ${speaker(i)}: Uh-huh.`,
    },
    {
      layout: 'bold speaker labels',
      opening: '4:15 **Patient:** It started yesterday.',
      line: (i: number) => `\n${time(260 + i)} **${speaker(i)}:** Uh-huh.`,
    },
    {
      layout: 'bracketed times and bold speaker labels',
      opening: '[04:15] **Patient:** It started yesterday.',
      line: (i: number) => `\n[${time(260 + i)}] **${speaker(i)}:** Uh-huh.`,
    },
    {
      layout: 'no times',
      opening: 'Patient: It started yesterday.',
      line: (i: number) => `\n${speaker(i)}: Uh-huh.`,
    },
    {
      layout: 'times past 99 minutes',
      opening: '99:58 Patient: It started yesterday.',
      line: (i: number) => `\n${100 + i}:00 ${speaker(i)}: Uh-huh.`,
    },
    {
      layout: 'the time after the speaker',
      opening: 'Patient (0:05): It started yesterday.',
      line: (i: number) => `\n${speaker(i)} (${time(10 + i)}): Okay.`,
    },
    {
      layout: 'a bold speaker with the time in brackets',
      opening: '**Patient [0:05]:** It started yesterday.',
      line: (i: number) => `\n**${speaker(i)} [${time(10 + i)}]:** Okay.`,
    },
    {
      layout: 'numbered lines',
      opening: '1. 0:05 Patient: It started yesterday.',
      line: (i: number) => `\n${i + 2}. ${time(10 + i)} ${speaker(i)}: Okay.`,
    },
    {
      layout: 'bulleted lines',
      opening: '- 0:05 Patient: It started yesterday.',
      line: (i: number) => `\n- ${time(10 + i)} ${speaker(i)}: Okay.`,
    },
    {
      layout: 'only a speaker label',
      opening: '0:05 Patient: It started yesterday.',
      line: (i: number) => `\n${time(10 + i)} Patient:`,
    },
  ])('collapses repeated lines with $layout', ({ opening, line }) => {
    const result = removeTranscriptLoop(opening + Array.from({ length: 60 }, (_, i) => line(i)).join(''));
    expect(result).toEqual({ transcript: `${opening}${line(0)}\n${TRANSCRIPT_LOOP_NOTE}`, looped: true });
  });

  it.each([
    { cut: 'mid-label', last: '41:40 Pati' },
    { cut: 'mid-text', last: '41:40 Patient: Uh-h' },
    { cut: 'mid-time', last: '41:4' },
  ])('drops a line the output limit cut off $cut after a line loop', ({ last }) => {
    const repeats = Array.from({ length: 30 }, (_, i) => `${time(2470 + i)} ${speaker(i)}: Uh-huh.`);
    expect(removeTranscriptLoop(['41:05 Patient: It hurts.', ...repeats, last].join('\n')).transcript).toBe(
      `41:05 Patient: It hurts.\n41:10 Provider: Uh-huh.\n${TRANSCRIPT_LOOP_NOTE}`
    );
  });

  it('collapses a loop that cycles through two lines', () => {
    const cycle = Array.from(
      { length: 50 },
      (_, i) => `${time(20 + i)} ${i % 2 ? 'Patient: Yes.' : 'Provider: Okay.'}`
    );
    expect(removeTranscriptLoop(['0:15 Patient: It hurts.', ...cycle].join('\n'))).toEqual({
      transcript: `0:15 Patient: It hurts.\n0:20 Provider: Okay.\n0:21 Patient: Yes.\n${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('drops the part of a cycle left over before the speech resumes', () => {
    const cycle = Array.from({ length: 41 }, (_, i) => `${time(i)} ${i % 2 ? 'Patient: Yes.' : 'Provider: Okay.'}`);
    expect(removeTranscriptLoop([...cycle, '1:00 Provider: Next topic.'].join('\n')).transcript).toBe(
      `0:00 Provider: Okay.\n0:01 Patient: Yes.\n${TRANSCRIPT_LOOP_NOTE}\n1:00 Provider: Next topic.`
    );
  });

  it('collapses a loop that cycles through four lines', () => {
    const turns = ['Provider: Any pain?', 'Patient: Yes.', 'Provider: Where?', 'Patient: Here.'];
    const cycle = Array.from({ length: 96 }, (_, i) => `${time(60 + i)} ${turns[i % 4]}`);
    expect(removeTranscriptLoop(cycle.join('\n'))).toEqual({
      transcript: `${cycle.slice(0, 4).join('\n')}\n${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });

  it('keeps the speech after repeated lines', () => {
    const silence = Array.from({ length: 24 }, (_, i) => `${time(70 + i)} [Silence]`);
    const transcript = ['1:05 Provider: Take a deep breath.', ...silence, '1:40 Provider: Lungs are clear.'].join('\n');
    expect(removeTranscriptLoop(transcript)).toEqual({
      transcript: `1:05 Provider: Take a deep breath.\n1:10 [Silence]\n${TRANSCRIPT_LOOP_NOTE}\n1:40 Provider: Lungs are clear.`,
      looped: true,
    });
  });

  it('handles a transcript of 120,000 blank lines', () => {
    const transcript = `0:00 Provider: Hello.${'\n'.repeat(120000)}0:05 Patient: Hi.`;
    expect(removeTranscriptLoop(transcript)).toEqual({ transcript, looped: false });
  });

  it('collapses a 16,000-copy loop at the end of a long transcript', () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `${time(i)} Provider: point ${i} of the plan.`);
    expect(removeTranscriptLoop(`${lines.join('\n')}\n50:00 Patient: ${'Uh-huh. '.repeat(16000)}`)).toEqual({
      transcript: `${lines.join('\n')}\n50:00 Patient: Uh-huh. ${TRANSCRIPT_LOOP_NOTE}`,
      looped: true,
    });
  });
});

describe('transcriptIsOnly', () => {
  const SENTINEL = 'NO_SPEECH_DETECTED';

  it.each([
    'NO_SPEECH_DETECTED\n',
    '0:00 NO_SPEECH_DETECTED',
    '**0:00** NO_SPEECH_DETECTED',
    '0:00 **Speaker:** NO_SPEECH_DETECTED',
    '0:00 - 0:15 NO_SPEECH_DETECTED',
    '0:00 — NO_SPEECH_DETECTED',
    '0:00 - 0:15: NO_SPEECH_DETECTED',
    '00:00:00,000 NO_SPEECH_DETECTED',
    'Patient (Maria): NO_SPEECH_DETECTED',
    '```\nNO_SPEECH_DETECTED\n```',
    '"NO_SPEECH_DETECTED"',
    '[NO_SPEECH_DETECTED].',
    `${'NO_SPEECH_DETECTED '.repeat(40)}NO_SPEECH_DET`,
    `${Array.from({ length: 30 }, (_, i) => `${time(i * 5)} NO_SPEECH_DETECTED`).join('\n')}\n2:3`,
  ])('is true for %j', (transcript) => {
    expect(transcriptIsOnly(transcript, SENTINEL)).toBe(true);
  });

  it.each([
    'Provider: does the phrase NO_SPEECH_DETECTED mean anything to you?',
    '0:00 NO_SPEECH_DETECTED\n0:30 Patient: Hello?',
    '0:00 NO_SPEECH',
    'NO_SPEECH_DETECTED\nPatient: NO',
    '',
  ])('is false for %j', (transcript) => {
    expect(transcriptIsOnly(transcript, SENTINEL)).toBe(false);
  });
});
