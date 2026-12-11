import { describe, expect, it } from 'vitest';
import { CODING_SOURCES } from './sources';

// Parse the address and check the host itself: a prefix check would accept "https://www.cms.gov.evil.example".
const ALLOWED_HOSTS = ['www.cms.gov', 'www.acepnow.com', 'www.acep.org'];

describe('coding source links', () => {
  it.each(Object.values(CODING_SOURCES).map((source) => [source.name, source.url] as const))(
    '%s is an https link to a known host',
    (_name, url) => {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe('https:');
      expect(ALLOWED_HOSTS).toContain(parsed.host);
    }
  );
});
