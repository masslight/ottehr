import { HumanName } from 'fhir/r4b';

export type NameMatcher = (typed: string) => boolean;

export const noNameMatches: NameMatcher = () => false;

export const nameWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export const humanNameWords = (names: HumanName[] | undefined): string[] =>
  (names ?? []).flatMap((name) =>
    [name.text, name.family, ...(name.given ?? []), ...(name.prefix ?? []), ...(name.suffix ?? [])].flatMap((part) =>
      part ? nameWords(part) : []
    )
  );

export const personNameMatcher =
  (storedWords: string[]): NameMatcher =>
  (typed) => {
    const words = nameWords(typed);
    return words.length > 0 && words.every((word) => storedWords.some((stored) => stored.startsWith(word)));
  };
