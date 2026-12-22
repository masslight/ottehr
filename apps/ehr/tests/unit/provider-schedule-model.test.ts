import { Settings } from 'luxon';
import { ProviderScheduleItem, ProviderScheduleVisit } from 'utils/lib/types/api/schedules/provider-schedule';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assignServiceColors,
  bookedCount,
  bookedText,
  bookingWarnings,
  buildGroupDay,
  buildProviderDay,
  busyAt,
  capacityAt,
  firstRow,
  fitCount,
  fitGaps,
  fitStart,
  fittingGaps,
  formatRanges,
  freeSegments,
  freeShade,
  gridBounds,
  groupCountText,
  groupFitCount,
  groupFullness,
  groupKindText,
  groupLeftText,
  groupMinutesOpen,
  groupVisitLength,
  hasBadRanges,
  isArrived,
  isNotWorking,
  layoutVisits,
  minutesOpen,
  noOfferText,
  Now,
  openGaps,
  partForTime,
  scheduleOverlapWarnings,
  SERVICE_PALETTE,
  timeKind,
  visitsOutside,
} from '../../src/features/provider-schedule/scheduleModel';
import {
  FIXTURE_DATE,
  fixtureGroups,
  fixtureResponse,
  LAB_SERVICE,
  SICK_SERVICE,
  visit,
  WELL_SERVICE,
} from './provider-schedule-fixture';

// The browser shares the fixture's timezone unless a test says otherwise.
Settings.defaultZone = 'America/Chicago';
const H = (h: number, m = 0): number => h * 60 + m;
const BEFORE: Now = { date: '2026-11-18', minutes: H(12) };
const providers = fixtureResponse().providers;
const withVisits = (schedule: ProviderScheduleItem, visits: ProviderScheduleVisit[]): ProviderScheduleItem => ({
  ...schedule,
  days: [{ ...schedule.days[0], visits }],
});
const [lin, nair, ortega, whitaker] = providers.map((p) => buildProviderDay(p, FIXTURE_DATE));

describe('provider schedule model', () => {
  it('builds one day per provider across schedules and locations', () => {
    expect(formatRanges(lin.ranges)).toBe('8:30 AM – 12:00 PM, 1:50 PM – 4:30 PM');
    expect(lin.visits).toHaveLength(3);
    expect(formatRanges(nair.ranges)).toBe('8:00 AM – 12:00 PM, 1:00 PM – 5:00 PM');
    expect(ortega.parts.map((p) => p.locationName)).toEqual(['Northside', 'Riverside']);
    expect(ortega.changed).toBe(true);
    expect(whitaker.changed).toBe(true);
    expect(whitaker.ranges).toEqual([]);
  });

  it('marks time only the Well schedule is open (req 15)', () => {
    expect(nair.serviceWindows).toEqual([
      expect.objectContaining({ start: H(13), end: H(17), label: 'Well visits only', serviceIds: [WELL_SERVICE.id] }),
    ]);
    expect(lin.serviceWindows).toEqual([]);
  });

  it('tints a lone single-service schedule\'s hours without an "only" label or warning (C1)', () => {
    const resp = fixtureResponse();
    const wellOnly = { ...resp.providers[1], schedules: [resp.providers[1].schedules[1]] };
    const day = buildProviderDay(wellOnly, FIXTURE_DATE);
    expect(day.serviceWindows).toEqual([
      { start: H(8), end: H(12), locationId: wellOnly.schedules[0].locationId, serviceIds: [WELL_SERVICE.id] },
      { start: H(13), end: H(17), locationId: wellOnly.schedules[0].locationId, serviceIds: [WELL_SERVICE.id] },
    ]);
    expect(bookingWarnings(day, H(9), 20, SICK_SERVICE.id)).toEqual([]);
  });

  it('gives each service the next palette color A to Z by name (as Admin lists them), cycling past the end', () => {
    // The server returns services in id order, so colors must not follow the input order.
    const colors = assignServiceColors([
      { id: 'c', code: 'well', name: 'Well visit' },
      { id: 'd', code: 'fu2', name: 'Follow-up' },
      { id: 'a', code: 'sick', name: 'sick visit' },
      { id: 'b', code: 'fu', name: 'Follow-up' },
    ]);
    expect(colors.get('fu')).toBe(SERVICE_PALETTE[0]);
    expect(colors.get('fu2')).toBe(SERVICE_PALETTE[1]);
    expect(colors.get('sick')).toBe(SERVICE_PALETTE[2]);
    expect(colors.get('well')).toBe(SERVICE_PALETTE[3]);
    const many = assignServiceColors(
      Array.from({ length: SERVICE_PALETTE.length + 1 }, (_, i) => ({ code: `s${i}`, name: `S${10 + i}` }))
    );
    expect(many.get(`s${SERVICE_PALETTE.length}`)).toBe(SERVICE_PALETTE[0]);
  });

  it('counts open minutes: hours minus visits, nothing in the past (req 5)', () => {
    // 210 + 160 open, minus 9:40–9:50 (two visits) and 10:00–10:20
    expect(minutesOpen(lin, BEFORE)).toBe(340);
    expect(minutesOpen(lin, { date: FIXTURE_DATE, minutes: H(14, 5) })).toBe(140);
    expect(openGaps(lin, { date: '2026-11-20', minutes: 0 })).toEqual([]);
  });

  it("Find room with a visit type uses each offering schedule's own hours (F2)", () => {
    const sick = { id: SICK_SERVICE.id, name: 'Sick visit' };
    const nairSick = buildProviderDay(providers[1], FIXTURE_DATE, false, sick);
    expect(nairSick.fit).toEqual({ ...sick, offers: true });
    // Only the Sick + follow-up schedule (8–12) counts, though Nair's Well schedule runs to 5.
    expect(fitGaps(nairSick, BEFORE).map((g) => [g.start, g.end])).toEqual([[H(8), H(12)]]);
    expect(openGaps(nairSick, BEFORE).map((g) => [g.start, g.end])).toEqual([
      [H(8), H(12)],
      [H(13), H(17)],
    ]);
    // "Offers all services" schedules count in full; a provider who doesn't offer the type has no room.
    expect(fitGaps(buildProviderDay(providers[0], FIXTURE_DATE, false, sick), BEFORE)).toEqual(openGaps(lin, BEFORE));
    const other = buildProviderDay(providers[1], FIXTURE_DATE, false, { id: 'svc-other', name: 'Sports physical' });
    expect(other.fit).toEqual({ id: 'svc-other', name: 'Sports physical', offers: false });
    expect(fitGaps(other, BEFORE)).toEqual([]);
    // The practice's visit type names keep their casing.
    expect(noOfferText(other.fit!)).toBe("Doesn't offer Sports physicals");
    expect(noOfferText({ id: 'svc-massage', name: 'Massage: 90 minutes' })).toBe("Doesn't offer Massage: 90 minutes");
    expect(lin.fit).toBeUndefined();
  });

  it('finds gaps a length fits in (req 17)', () => {
    const fits = fittingGaps(openGaps(lin, BEFORE), 30);
    expect(fits.map((g) => [g.start, g.end])).toEqual([
      [H(8, 30), H(9, 40)],
      [H(10, 20), H(12)],
      [H(13, 50), H(16, 30)],
    ]);
  });

  it('Find room starts only on 10-minute rows (R2-C2)', () => {
    const resp = fixtureResponse();
    const p = { ...resp.providers[0], schedules: [resp.providers[0].schedules[0]] };
    p.schedules[0].days[0].visits = [visit('a', 'Noah Diaz', '08:30', 15), visit('b', 'Leo Park', '10:00', 20)];
    const day = buildProviderDay(p, FIXTURE_DATE);
    const [first] = fittingGaps(openGaps(day, BEFORE), 15);
    expect([first.start, first.end]).toEqual([H(8, 45), H(10)]);
    expect(firstRow(first)).toBe(H(8, 50));
    // A click near the gap end moves up to the last row the visit fits from: 9:40, not 9:45.
    expect(fitStart(first, H(9, 50), 15)).toBe(H(9, 40));
    expect(fitStart(first, H(9, 10), 15)).toBe(H(9, 10));
    // 8:45–9:00 holds 15 minutes but no 10-minute row a 15-minute visit fits from.
    const short = { ...first, end: H(9) };
    expect(fittingGaps([short], 15)).toEqual([]);
  });

  it('counts Find room fits from the first 10-minute row of each gap (R3-C2)', () => {
    const resp = fixtureResponse();
    const p = { ...resp.providers[0], schedules: [resp.providers[0].schedules[0]] };
    p.schedules[0].days[0].ranges = [{ start: '08:30', end: '12:00' }];
    p.schedules[0].days[0].visits = [visit('a', 'Noah Diaz', '08:30', 15), visit('b', 'Leo Park', '10:15', 15)];
    // Openings 8:45–10:15 and 10:30–12:00; back to back on rows: 8:50, 9:20, then 10:30, 11:00, 11:30.
    expect(fitCount(openGaps(buildProviderDay(p, FIXTURE_DATE), BEFORE), 30)).toBe(5);
  });

  it('gives the time-based booking warnings (req 13)', () => {
    expect(bookingWarnings(lin, H(9, 40))).toEqual([
      "Overlaps Noah Diaz's visit at 9:40 AM (10 min).",
      "Overlaps Leo Park's visit at 9:40 AM (10 min).",
    ]);
    expect(bookingWarnings(lin, H(12, 10))).toEqual(["Blocked on Avery Lin's schedule (12:00 PM – 1:50 PM)."]);
    expect(bookingWarnings(lin, H(8))).toEqual(["Before Avery Lin's hours (starts at 8:30 AM)."]);
    expect(bookingWarnings(lin, H(16, 30))).toEqual(["After Avery Lin's hours (ends at 4:30 PM)."]);
    expect(bookingWarnings(lin, H(11))).toEqual([]);
  });

  it('says a warning once when it would repeat (two visits by one patient at one time)', () => {
    const twice = {
      ...providers[0],
      schedules: [
        withVisits(providers[0].schedules[0], [
          visit('a', 'Noah Diaz', '09:40', 10),
          visit('b', 'Noah Diaz', '09:40', 10),
        ]),
      ],
    };
    expect(bookingWarnings(buildProviderDay(twice, FIXTURE_DATE), H(9, 40))).toEqual([
      "Overlaps Noah Diaz's visit at 9:40 AM (10 min).",
    ]);
  });

  it("a no-show's time counts as open, like a cancelled visit's, though it still shows", () => {
    // Lin's 9:40 double-booking: Noah Diaz didn't show.
    const noShow = {
      ...providers[0],
      schedules: [
        withVisits(providers[0].schedules[0], [
          visit('a', 'Noah Diaz', '09:40', 10, { status: 'no show' }),
          visit('b', 'Leo Park', '09:40', 10),
          visit('c', 'Mia Chen', '10:00', 20),
        ]),
      ],
    };
    const day = buildProviderDay(noShow, FIXTURE_DATE);
    expect(day.visits).toHaveLength(3);
    expect(bookedCount(day)).toBe(2);
    // One provider's Month lists the no-show too, so its count names it and the numbers add up.
    expect(bookedText(day)).toBe('2 booked · 1 no-show');
    expect(minutesOpen(day, BEFORE)).toBe(340);
    // "N outside" (Month, Week, the editors) leaves the no-show out too: there is nothing to rebook.
    expect(visitsOutside(day.visits, [{ start: H(10), end: H(12) }]).map((v) => v.visit.patientName)).toEqual([
      'Leo Park',
    ]);
    expect(layoutVisits(day.visits).map((v) => [v.visit.patientName, v.doubleBooked])).toEqual([
      ['Noah Diaz', false],
      ['Leo Park', false],
      ['Mia Chen', false],
    ]);
    expect(bookingWarnings(day, H(9, 40))).toEqual(["Overlaps Leo Park's visit at 9:40 AM (10 min)."]);
    // Only the no-show at a time: fully open.
    const onlyNoShow = {
      ...providers[0],
      schedules: [withVisits(providers[0].schedules[0], [visit('a', 'Noah Diaz', '09:40', 10, { status: 'no show' })])],
    };
    const open = buildProviderDay(onlyNoShow, FIXTURE_DATE);
    expect(bookedCount(open)).toBe(0);
    expect(bookedText(open)).toBe('1 no-show');
    expect(minutesOpen(open, BEFORE)).toBe(370);
    expect(bookingWarnings(open, H(9, 40))).toEqual([]);
    expect(fittingGaps(openGaps(open, BEFORE), 30).map((g) => [g.start, g.end])[0]).toEqual([H(8, 30), H(12)]);
  });

  it("warns that the provider isn't working at the picked office that day, and where they are instead", () => {
    expect(bookingWarnings(whitaker, H(10))).toEqual(["Sam Whitaker isn't working at Northside that day."]);
    expect(bookingWarnings(whitaker, H(10), 30)).toEqual(["Sam Whitaker isn't working at Northside that day."]);
    // Ortega has a Northside schedule but no hours there that day; he is at Riverside in the afternoon.
    const ortegaAway = {
      ...providers[2],
      schedules: [{ ...providers[2].schedules[0], days: [{ ...providers[2].schedules[0].days[0], ranges: [] }] }],
      elsewhere: [{ date: FIXTURE_DATE, locationName: 'Riverside', ranges: [{ start: '13:00', end: '17:00' }] }],
    };
    const day = buildProviderDay(ortegaAway, FIXTURE_DATE);
    expect(isNotWorking(day)).toBe(true);
    expect(bookingWarnings(day, H(14))).toEqual([
      "Marcus Ortega isn't working at Northside that day.",
      'Marcus Ortega is at Riverside then (1:00 PM – 5:00 PM).',
    ]);
    expect(bookingWarnings(day, H(9))).toEqual(["Marcus Ortega isn't working at Northside that day."]);
  });

  it("shows and warns about the provider's time at an office that isn't picked", () => {
    const ortegaHere = {
      ...providers[2],
      schedules: providers[2].schedules.filter((s) => s.locationName === 'Northside'),
      elsewhere: [{ date: FIXTURE_DATE, locationName: 'Riverside', ranges: [{ start: '13:00', end: '17:00' }] }],
    };
    const day = buildProviderDay(ortegaHere, FIXTURE_DATE);
    expect(day.elsewhere).toEqual([{ locationName: 'Riverside', ranges: [{ start: H(13), end: H(17) }] }]);
    expect(bookingWarnings(day, H(14))).toContain('Marcus Ortega is at Riverside then (1:00 PM – 5:00 PM).');
    expect(bookingWarnings(day, H(9))).toEqual([]);
    expect(gridBounds([day]).end).toBe(H(17));
  });

  it('adds the length and service warnings on Add Visit (req 15, 43)', () => {
    expect(bookingWarnings(lin, H(11, 50), 20)).toEqual(['Runs 10 min into blocked time (12:00 PM – 1:50 PM).']);
    expect(bookingWarnings(lin, H(16, 20), 20)).toEqual(["Ends at 4:40 PM, 10 min past Avery Lin's hours."]);
    expect(bookingWarnings(nair, H(13), 20, SICK_SERVICE.id)).toEqual(['1:00 PM – 5:00 PM is for Well visits only.']);
    expect(bookingWarnings(nair, H(13), 20, WELL_SERVICE.id)).toEqual([]);
  });

  it('books a clicked time at the location whose hours hold it', () => {
    expect(partForTime(ortega, H(14))?.locationName).toBe('Riverside');
    expect(partForTime(ortega, H(12, 20))?.locationName).toBe('Northside');
    expect(timeKind(ortega.ranges, H(12, 20))).toBe('blocked');
  });

  it('puts overlapping visits side by side (req 10)', () => {
    const laid = layoutVisits(lin.visits);
    expect(laid.map((v) => [v.visit.patientName, v.lane, v.lanes, v.doubleBooked])).toEqual([
      ['Noah Diaz', 0, 2, true],
      ['Leo Park', 1, 2, true],
      ['Mia Chen', 0, 1, false],
    ]);
  });

  it('checks the hours editor times (req 30)', () => {
    expect(hasBadRanges([{ start: H(9), end: H(8) }])).toBe(true);
    expect(hasBadRanges([{ start: H(8, 22), end: H(12) }])).toBe(true);
    expect(
      hasBadRanges([
        { start: H(8), end: H(12) },
        { start: H(11), end: H(13) },
      ])
    ).toBe(true);
    expect(
      hasBadRanges([
        { start: H(8), end: H(12) },
        { start: H(12), end: H(13) },
      ])
    ).toBe(false);
  });

  it("warns when a schedule's hours overlap the provider's other schedule there, one line per stretch", () => {
    const well = {
      label: 'Well',
      ranges: [
        { start: H(8), end: H(9) },
        { start: H(11), end: H(12) },
        { start: H(13), end: H(17) },
      ],
    };
    expect(scheduleOverlapWarnings('Priya Nair', [{ start: H(8, 30), end: H(12) }], [well])).toEqual([
      "Overlaps Priya Nair's Well hours (8:30 AM – 9:00 AM).",
      "Overlaps Priya Nair's Well hours (11:00 AM – 12:00 PM).",
    ]);
    expect(scheduleOverlapWarnings('Priya Nair', [{ start: H(9), end: H(11) }], [well])).toEqual([]);
    expect(
      scheduleOverlapWarnings('Priya Nair', [{ start: H(12), end: H(13) }], [well, { label: 'Sick', ranges: [] }])
    ).toEqual([]);
  });

  describe('in a browser on another timezone', () => {
    afterEach(() => (Settings.defaultZone = 'America/Chicago'));

    it('shows Chicago hours and visits in Denver time; Add Visit keeps location time', () => {
      Settings.defaultZone = 'America/Denver';
      const day = buildProviderDay(providers[0], FIXTURE_DATE);
      expect(formatRanges(day.ranges)).toBe('7:30 AM – 11:00 AM, 12:50 PM – 3:30 PM');
      expect(day.visits[0].start).toBe(H(8, 40));
      expect(formatRanges(buildProviderDay(providers[0], FIXTURE_DATE, true).ranges)).toBe(
        '8:30 AM – 12:00 PM, 1:50 PM – 4:30 PM'
      );
    });
  });

  it('spans the grid over everyone shown, 8am–6pm when nobody works (req 44)', () => {
    expect(gridBounds([lin, nair])).toEqual({ start: H(8), end: H(17) });
    expect(gridBounds([whitaker])).toEqual({ start: H(8), end: H(18) });
  });

  it('marks arrived from the Tracking Board status (req 45)', () => {
    expect(isArrived('arrived')).toBe(true);
    expect(isArrived('discharged')).toBe(true);
    expect(isArrived('pending')).toBe(false);
  });

  describe('group columns', () => {
    const [labGroup, pedsGroup] = fixtureGroups();
    const lab = buildGroupDay(labGroup, FIXTURE_DATE, providers);
    const peds = buildGroupDay(pedsGroup, FIXTURE_DATE, providers);

    it("a group's own schedule takes its per-hour count of visits at one time", () => {
      expect(lab.group).toEqual({ id: labGroup.groupId, strategy: 'owns', members: [], visitLength: 15 });
      expect(lab.capacity).toEqual([{ start: H(8), end: H(12), count: 2 }]);
      expect(capacityAt(lab, H(9))).toBe(2);
      expect(busyAt(lab, H(9))).toBe(3);
      // 9:00–9:10 holds 3 visits for a count of 2: no room there; 2 open everywhere else.
      expect(freeSegments(lab, BEFORE)).toEqual([
        { start: H(8), end: H(9), count: 2 },
        { start: H(9, 10), end: H(12), count: 2 },
      ]);
      expect(openGaps(lab, BEFORE).map((g) => [g.start, g.end])).toEqual([
        [H(8), H(9)],
        [H(9, 10), H(12)],
      ]);
      expect(minutesOpen(lab, BEFORE)).toBe(230);
      // Darker where fewer are open, the same way as Month: 2 of 2 open is lightest, 1 of 2 darker.
      expect(freeShade(lab, { start: H(8), end: H(9), count: 2 })).toBeCloseTo(0.08);
      expect(freeShade(lab, { start: H(8), end: H(9), count: 1 })).toBeCloseTo(0.24);
      // Only the third visit at 9:00 is double-booked.
      expect(layoutVisits(lab.visits, lab).map((v) => [v.visit.patientName, v.doubleBooked])).toEqual([
        ['Ava Brooks', true],
        ['Eli Stone', true],
        ['Zoe Kim', true],
      ]);
      const twoAtNine = { ...lab, visits: lab.visits.slice(0, 2) };
      expect(layoutVisits(twoAtNine.visits, twoAtNine).map((v) => v.doubleBooked)).toEqual([false, false]);
      // A second visit at a time with room left doesn't warn; a third does.
      expect(bookingWarnings({ ...lab, visits: lab.visits.slice(0, 1) }, H(9))).toEqual([]);
      expect(bookingWarnings(twoAtNine, H(9))).toEqual([
        "Overlaps Ava Brooks's visit at 9:00 AM (10 min).",
        "Overlaps Eli Stone's visit at 9:00 AM (10 min).",
      ]);
      expect(bookingWarnings(lab, H(12, 30))).toEqual(["After Lab's hours (ends at 12:00 PM)."]);
    });

    it('a pooled group adds up its members: hours, visits with initials, how many are free', () => {
      expect(peds.group?.strategy).toBe('pools-providers');
      expect(peds.group?.members.map((m) => m.provider.name)).toEqual(['Avery Lin', 'Priya Nair']);
      expect(formatRanges(peds.ranges)).toBe('8:00 AM – 12:00 PM, 1:00 PM – 5:00 PM');
      expect(peds.visits.map((v) => [v.visit.patientName, v.member?.initials])).toEqual([
        ['Noah Diaz', 'AL'],
        ['Leo Park', 'AL'],
        ['Mia Chen', 'AL'],
      ]);
      // 8:00–8:30 only Nair works (1), 8:30–12:00 both (2); Lin's 9:40 and 10:00 visits leave Nair alone then.
      expect(freeSegments(peds, BEFORE)).toEqual([
        { start: H(8), end: H(8, 30), count: 1 },
        { start: H(8, 30), end: H(9, 40), count: 2 },
        { start: H(9, 40), end: H(9, 50), count: 1 },
        { start: H(9, 50), end: H(10), count: 2 },
        { start: H(10), end: H(10, 20), count: 1 },
        { start: H(10, 20), end: H(12), count: 2 },
        { start: H(13), end: H(13, 50), count: 1 },
        { start: H(13, 50), end: H(16, 30), count: 2 },
        { start: H(16, 30), end: H(17), count: 1 },
      ]);
      // Lin's two 9:40 visits aren't the pool's double-booking: Nair is still free then.
      expect(layoutVisits(peds.visits, peds).every((v) => !v.doubleBooked)).toBe(true);
      expect(bookingWarnings(peds, H(9, 40))).toEqual([]);
    });

    it("a member's day-off booking takes none of the other members' room", () => {
      // The Chrome check: Lin has no hours that day but a "Book anyway" visit 10:20–11:20; Nair works 8–12, 1–5.
      const linOff = {
        ...providers[0],
        schedules: [
          {
            ...providers[0].schedules[0],
            days: [{ date: FIXTURE_DATE, ranges: [], changed: false, visits: [visit('d', 'Ivy Hale', '10:20', 60)] }],
          },
        ],
      };
      const pool = buildGroupDay(pedsGroup, FIXTURE_DATE, [linOff, ...providers.slice(1)]);
      expect(pool.visits.map((v) => [v.visit.patientName, v.member?.initials])).toEqual([['Ivy Hale', 'AL']]);
      expect(busyAt(pool, H(10, 30))).toBe(0);
      expect(freeSegments(pool, BEFORE)).toEqual([
        { start: H(8), end: H(12), count: 1 },
        { start: H(13), end: H(17), count: 1 },
      ]);
      expect(minutesOpen(pool, BEFORE)).toBe(480);
      expect(bookingWarnings(pool, H(10, 30))).toEqual([]);
      expect(layoutVisits(pool.visits, pool).map((v) => v.doubleBooked)).toEqual([false]);
    });

    it('a visit that runs past the hours is not double-booked in a group column', () => {
      // Lin's 3:40 visit runs to 5:10; her hours end at 4:30 and the pool's at 5:00. Nobody else is booked then.
      const late = visit('v9', 'Ira Bell', '15:40', 90);
      const linLate = { ...providers[0], schedules: [withVisits(providers[0].schedules[0], [late])] };
      const pedsLate = buildGroupDay(pedsGroup, FIXTURE_DATE, [linLate, ...providers.slice(1)]);
      expect(layoutVisits(pedsLate.visits, pedsLate).map((v) => [v.visit.patientName, v.doubleBooked])).toEqual([
        ['Ira Bell', false],
      ]);
      // The same on a group's own schedule: Lab closes at 12:00, its 11:50 visit runs 10 minutes past.
      const labLate = {
        ...labGroup,
        schedules: [withVisits(labGroup.schedules[0], [visit('l9', 'Ira Bell', '11:50', 20)])],
      };
      const lab2 = buildGroupDay(labLate, FIXTURE_DATE, providers);
      expect(layoutVisits(lab2.visits, lab2).map((v) => v.doubleBooked)).toEqual([false]);
      // Two of them at once past closing still aren't; only more than the count inside hours is.
      const labTwoLate = {
        ...labGroup,
        schedules: [
          withVisits(labGroup.schedules[0], [
            visit('l9', 'Ira Bell', '11:50', 20),
            visit('l10', 'Kai Roe', '11:50', 20),
          ]),
        ],
      };
      const lab3 = buildGroupDay(labTwoLate, FIXTURE_DATE, providers);
      expect(layoutVisits(lab3.visits, lab3).map((v) => v.doubleBooked)).toEqual([false, false]);
    });
  });

  describe('groups in Week and Month', () => {
    const [labGroup, pedsGroup] = fixtureGroups();
    const lab = buildGroupDay(labGroup, FIXTURE_DATE, providers);
    const peds = buildGroupDay(pedsGroup, FIXTURE_DATE, providers);

    it("counts a group's visits in the shortest usual length of the services it offers, else 15 min", () => {
      const services = [
        { id: LAB_SERVICE.id, durationMinutes: 20 },
        { id: SICK_SERVICE.id, durationMinutes: 10 },
      ];
      expect(groupVisitLength(labGroup, services)).toBe(20);
      expect(groupVisitLength(labGroup, [{ id: SICK_SERVICE.id, durationMinutes: 10 }])).toBe(15);
      expect(groupVisitLength(labGroup, [{ id: LAB_SERVICE.id }])).toBe(15);
      const offersAll = { ...labGroup, schedules: [{ ...labGroup.schedules[0], allServices: true }] };
      expect(groupVisitLength(offersAll, services)).toBe(10);
    });

    it('own schedule: visits that still fit, per place, in its service length or the Find room length', () => {
      // 2 places, each 8:00–9:00 and 9:10–12:00 free: 4 + 11 fifteen-minute visits each.
      expect(groupFitCount(lab, BEFORE, 15)).toBe(30);
      expect(groupFitCount(lab, BEFORE, 30)).toBe(14);
      expect(groupCountText(lab, BEFORE, 0)).toBe('3 booked · 30 more');
      expect(groupCountText(lab, BEFORE, 30)).toBe('3 booked · 14 more');
      const twenty = buildGroupDay(labGroup, FIXTURE_DATE, providers, undefined, 20);
      expect(groupLeftText(twenty, BEFORE, 0)).toBe('22 more');
      // Past days leave out what's left, like providers' minutes open.
      expect(groupCountText(lab, { date: '2026-11-20', minutes: 0 }, 0)).toBe('3 booked');
      expect(groupFullness(lab, BEFORE, 0)).toBeCloseTo(1 - 30 / 32);
      expect(groupKindText([lab])).toBe('Own schedule · 2 at a time');
    });

    it("pooled: the members' minutes open together, and Find room counts each member like a provider", () => {
      expect(groupMinutesOpen(peds, BEFORE)).toBe(340 + 480);
      expect(groupCountText(peds, BEFORE, 0)).toBe('2 providers · 820 min open');
      expect(groupFitCount(peds, BEFORE, 30)).toBe(10 + 16);
      expect(groupFullness(peds, BEFORE, 0)).toBeCloseTo(1 - 820 / 850);
      expect(groupKindText([peds])).toBe('Pooled · 2 providers');
    });
  });
});
