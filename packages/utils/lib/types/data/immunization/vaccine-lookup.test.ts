import { describe, expect, it } from 'vitest';
import { getMvxManufacturer } from './vaccine-lookup';

describe('getMvxManufacturer', () => {
  it('finds a manufacturer of the list by its MVX code', () => {
    expect(getMvxManufacturer('MSD')).toEqual({ mvx: 'MSD', name: 'Merck and Co., Inc.' });
  });

  it('finds nothing for a code the list does not have, or for no code', () => {
    expect(getMvxManufacturer('1111fff')).toBeUndefined();
    // codes are matched as the list writes them
    expect(getMvxManufacturer('msd')).toBeUndefined();
    expect(getMvxManufacturer('')).toBeUndefined();
    expect(getMvxManufacturer(undefined)).toBeUndefined();
  });
});
