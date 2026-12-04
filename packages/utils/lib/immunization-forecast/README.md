# Immunization forecast engine

Pure TypeScript implementation of the CDC **CDSi Logic Specification for ACIP Recommendations v4.6** (evaluation of
administered doses, forecasting of the next dose, series selection, vaccine-group assembly), driven by the CDSi
supporting data shipped as JSON under `data/<version>/`. No I/O, no clock, no FHIR: the caller passes the patient's
doses and marks and gets one result per vaccine group. Admin › Clinical › Vaccine Schedule shows the same data
through `schedule-view.ts`; no patient screen calls the engine yet.

## Public API

```ts
import { forecastImmunizations } from 'utils/lib/immunization-forecast/engine';
import { ImmunizationForecastInput, ImmunizationForecast } from 'utils/lib/immunization-forecast/types';

const result: ImmunizationForecast = forecastImmunizations(input);
```

`forecastImmunizations(input: ImmunizationForecastInput, rules?: RulesData): ImmunizationForecast`
(`rules` defaults to the shipped data; tests pass other data.)

### Input (`types.ts`)

| Field | Meaning |
| --- | --- |
| `dob` | ISO `yyyy-mm-dd`. |
| `sex` | FHIR administrative gender; only the HPV series depend on it. |
| `birthCountry` | As the data spells it (`"U.S."`); leave it out when unknown. Only used for varicella immunity by date of birth, which needs `"U.S."`. |
| `asOf` | Assessment date (CDSi "assessment date"), ISO. Pass today in the practice's time zone. |
| `doses[]` | `{ id, date: string \| null, cvx, source: 'administered' \| 'external', externalSource? }`. `externalSource` is the NIP001 code (`IMMUNIZATION_REPORT_ORIGIN`): `'04'` = the patient's or family's recall. |
| `marks` | Per group: `{ type: 'immune' \| 'contraindicated' \| 'declined', date, by, note? }`. A mark overrides the group's status. |
| `groups` | Optional list of group ids to compute. |

Input rules:

- Doses without a date, with a day that does not exist (2025-02-31) or dated after `asOf` are shown (`status: 'not-counted'`, reason "Date unknown", "Invalid date" or "Future date") but never counted, and take no part in live-virus spacing.
- Recalled doses (`externalSource: '04'`) are not counted, **except** COVID-19, influenza, PPSV23 (CVX 33) and polio
  given at 18 y or older (the CDC self-report rule).
- Every other external source counts like an administered dose.
- A CVX that maps to none of the forecast antigens is returned in `unmappedDoses`.

### Output

`ImmunizationForecast { asOf, dataVersion, groups: ImmunizationGroupForecast[], unmappedDoses }`. Per group:

| Field | Meaning |
| --- | --- |
| `group`, `label` | Lane id (`hepb`, `rota`, `dtap`, `hib`, `pcv`, `ipv`, `rsv`, `flu`, `covid`, `mmr`, `var`, `hepa`, `hpv`, `menacwy`, `menb`, `zoster`, `pneumo-adult`, `rsv-adult`) and display name. See `groups.ts`. |
| `status` | `notyet` (nothing given, not due) · `uptodate` (every dose due so far given, more later) · `due` (recommended ≤ asOf ≤ past due) · `pastdue` · `complete` (series finished, or no more doses recommended) · `agedout` (too old to start, with no dose given) · `immune` / `contraindicated` / `declined` (marks, or immunity by date of birth). |
| `seriesStatus` | The CDSi status behind it: `Not Complete`, `Complete`, `Aged Out`, `Not Recommended`, `Immune`. `Aged Out` and `Not Recommended` show as `agedout` when no dose was given and `complete` otherwise; `notes` says why. |
| `targetDoses`, `targetText` | `4` / `"4"`, `"5, then Tdap at 11–12 y"`, `"Every season"`. |
| `doses[]` | One per input dose of the group: `doseNumber`, `status` (`valid`, `invalid`, `extraneous`, `not-counted`), `reason`, `counted`, and for counted doses the `window` it was due in (earliest / recommended / pastDue) plus `timing` (`early`, `on-time`, `late`). |
| `next` | `{ n, earliest, recommended, pastDue \| null, latest \| null, cvx[], note, seasonEnd? }` or `null`. Seasonal doses have no past-due date; `seasonEnd` is the season's last day (inclusive) when the data publishes one (flu, infant RSV; COVID has none). `cvx` lists the vaccines the data recommends for the dose (forecastVaccineType = Y). |
| `notNeeded` | 1-based dose numbers the patient no longer needs (skipped by age or history, e.g. Hib/PCV dose 4 for a healthy child 5 y or older). |
| `mark`, `notes` | The active mark; plain-language notes (skip descriptions, "Patient has exceeded the maximum age", …). |

Adult-only lanes (`pneumo-adult`, `rsv-adult`) are returned for patients 19 y and older; the childhood `pcv` and `rsv`
lanes are returned for children, or for adults who have doses in them. Pass `groups` to force any lane.

### Children and adults

The AAP childhood values (`data/aap-overrides.ts`) apply to dates before the patient's 19th birthday and the CDC values
from it on. For the forecast that date is `asOf`, so an adult's next dose, dates and note are the CDC's; for a dose
already given it is the date given, so a childhood dose keeps the AAP reading (an HPV dose at 9½ stays on time) after
the patient turns 19. The CDC adult test cases pass on the shipped rules as well as on the CDC data.

What the forecast does for adults without risk conditions, as the data and the CDSi series selection give it:

- Hep A and polio are only continued: a series started earlier is completed, but an unvaccinated adult is `agedout`.
  For polio the data has an adult catch-up series whose guidance says unvaccinated adults "should complete a primary
  vaccination series with IPV", but with no dose given CDSi selects the default childhood series, which ends at
  18 years. No CDC test case covers an unvaccinated adult; the clinical question is open.
- Rotavirus, Hib and childhood PCV are never forecast for adults: their shipped series end at 8 months or 5 years.
- Adult doses that need a patient condition come from Risk series, which are not shipped (see below). The converter
  drops them without recording which ones, so "not forecast" means "not in the shipped data", not "not recommended".

## How it works (files)

| File | CDSi chapter |
| --- | --- |
| `dates.ts` | 3.4 date calculations (`"6 weeks - 4 days"`, CALCDT-1..6). |
| `engine.ts` | 4.2 organize history (CVX → antigens, incl. age-dependent associations such as zoster → varicella), 5.1 relevant series, 8 select best series, 9 vaccine group forecast, Ottehr status mapping, marks, self-report rule. Public entry point. |
| `evaluate.ts` | 6 evaluate each dose (conditional skip, inadvertent vaccine, age with the 4-day grace period, preferable/allowable intervals, live-virus conflicts, preferable/allowable vaccine) and 7 forecast (skip, immunity, forecast need, dates, validate). Also computes the window of each counted dose. |
| `groups.ts` | Output lanes ↔ CDSi vaccine groups / series groups. |
| `rules-types.ts` | Shape of the converted supporting data. |
| `data/rules-data.ts` | Loads the current data version and builds the lookups. |
| `data/aap-overrides.ts` | The AAP 2026 childhood differences, applied on top of the CDC data (children only). |
| `schedule-view.ts` | The Admin › Vaccine Schedule page's view of the data: Children, Adults (`ADULT_LANES`) and Seasonal tabs. |
| `data/schedule-classifications.ts` | The page's Routine / Shared decision / Risk-based tags, each with what it rests on. |

What is **not** implemented: coded patient observations (indications, contraindications, immunity by clinical
history), so Risk series are not shipped and risk-based extra doses are the provider's call;
dose conditions (expired lot, sub-potent); trade-name/volume checks (CDSi ignores them for validity too).

## Rules data and versioning

`data/<version>/` holds `manifest.json` (sources and versions), `schedule.json` (CVX → antigen map, live-virus
conflicts, vaccine groups) and `antigens/<antigen>.json`. The engine imports one version (`data/rules-data.ts`);
older versions can stay in the repo for diffing.

Current version **2026-11**:

| Antigens | Source | Version |
| --- | --- | --- |
| Influenza, COVID-19, RSV | AIRA medical societies (AAP/AAFP/ACOG/IDSA) Supporting Data, `Version 26.1.zip` (Sept 2026, 2026–27 season) | 26.1 |
| All others (HepB, Rotavirus, Diphtheria/Tetanus/Pertussis, Hib, Pneumococcal, Polio, Measles/Mumps/Rubella, Varicella, HepA, HPV, Meningococcal, Meningococcal B, Zoster) and the schedule file | CDC CDSi Supporting Data `supporting-data-4.64-508.zip` (AIRA mirror) | 4.64 |

AIRA's medical-societies release 26.1 covers **only** the respiratory-season antigens; AIRA has not published
CDSi-format data for the rest of the 2026 AAP childhood schedule ("currently out of scope" in its release notes), so
the childhood routine schedule comes from the CDC data, with the AAP 2026 schedule's differences applied on top by
`data/aap-overrides.ts` for patients under 19 (the forecast and the Admin › Vaccine Schedule page run with them; the
CDSi test cases do not): HPV recommended from 9 years with the AAP's "between 9 and 12 years" guidance in place of ACIP's "11 or 12";
MMRV preferable for MMR/varicella dose 1 from 12 months (no preference vs MMR + varicella), with the AAP's dose 2
preference for MMRV at 4–6 years as guidance text only, since CDSi ranks no preferable vaccine above another; DTaP
dose 4 from 12 months when 6 months have passed since dose 3 (CDC 4.64 forecasts it from 15 months). Not applied:
MenQuadfi from 6 weeks (no shipped MenACWY series starts before 10 years), the AAP's "should be offered" status for
COVID-19 at 2–18 years (no CDSi or engine status for it) and the mNEXSPIKE 12-week interval (CDSi intervals cannot
depend on the product about to be given). The differences were entered by hand and await clinical review; the MMRV one
is open: the AAP text expresses no preference between MMR plus varicella and MMRV for dose 1, while the ticket reads
"MMRV for MMR/varicella dose 1", and CDSi has only "preferable" (recommended, unranked) and "allowable" (counts, not
recommended; CDC 4.64's status for MMRV under 4 years). Re-check the list against AAP's published schedule when AIRA ships a
fuller release or the data version moves (CDC 4.65 reverted its MMRV change under the legal stay). CDC 4.65/4.66 and
test cases 4.46/4.47 are on cdc.gov behind a bot check that refuses scripted downloads; 4.64 and test cases 4.45
came from AIRA's mirror.

### Updating the data (each season, and when CDC/AIRA publish)

1. Download the zips: CDC from https://www.cdc.gov/iis/cdsi/index.html (use a browser), AIRA from
   https://www.immregistries.org/clinical-decision-support. Keep the zips as downloaded; there is no need to unzip them.
2. Convert:
   ```sh
   npx tsx scripts/immunization-forecast/convert-supporting-data.ts \
     --cdc-zip "<cdc zip>" --cdc-zip-url "<URL the cdc zip was downloaded from>" --cdc-version 4.66 \
     --aira-zip "<aira zip>" --aira-zip-url "<URL the aira zip was downloaded from>" --aira-version 27.1 \
     --out packages/utils/lib/immunization-forecast/data/2027-09
   ```
   The converter reads the XML straight from the zips (with `unzip`), so the file name, download URL and SHA-256 it
   writes into `manifest.json` for each zip belong to the archive the rules came from. Antigens present in the AIRA
   zip replace the CDC ones.
3. Point `data/rules-data.ts` at the new folder (imports + nothing else).
4. Refresh the CDSi test fixture if a new test-case workbook exists:
   ```sh
   npx tsx scripts/immunization-forecast/convert-test-cases.ts \
     --xlsx "<CDSi_Healthy_Childhood_and_Adult_Test_Cases_vX.xlsx>" --version X \
     --url "<URL the workbook was downloaded from>" \
     --out packages/utils/lib/immunization-forecast/test-data/cdsi-test-cases.json
   ```
   The seasonal groups in the CDC workbook describe the CDC season; the test converts the matching CDC seasonal
   antigens into `test-data/cdc-<version>/` (`--antigens "Influenza,COVID-19,RSV"`) and runs FLU/COVID-19/RSV on them.
5. Run the tests (below) and update `test-data/cdsi-known-failures.json` only for failures you have understood.

Raw downloads are not committed (the CDC zip is 2.4 MB, the AIRA zip 0.5 MB). Their file names, download URLs and
SHA-256 checksums are: `data/<version>/manifest.json` has them for the two supporting-data zips, and the header of
`test-data/cdsi-test-cases.json` has them for the test-case workbook. To check a download is the file the data was
converted from, compare `shasum -a 256 <file>` with the recorded value.

The 2026-11 data was re-converted from fresh downloads on 2026-11-20, and again on 2026-12-04 straight from the zips
(whose SHA-256 matched the manifest). Both times the rules and the seasonal test fixtures under `test-data/cdc-4.64/`
matched the committed files byte for byte; only the manifest's `generatedAt` date differs.

## Vaccine Schedule page tags

The supporting data has no tag field, so `data/schedule-classifications.ts` lists every vaccine's tag per tab and,
where it changes with age or risk, per group of patients, with what each one rests on: wording quoted from the data,
a confirmed clinical decision, or the CDSi Standard series rule (CDC data only). An entry without a level shows as
awaiting clinical review; nothing falls back to Routine. The tests pin which entries await review and check every
quote against the shipped data.

## Tests

```sh
cd packages/utils
npx vitest run lib/immunization-forecast                      # everything
npx vitest run lib/immunization-forecast/cdsi-test-cases.test.ts --silent=false   # with the per-group report
```

- `cdsi-test-cases.test.ts`: all 1013 CDC CDSi healthy childhood and adult test cases (v4.45). The suite prints
  pass/fail per vaccine group and asserts that the failing ids equal `test-data/cdsi-known-failures.json`
  (currently empty: 1013/1013 pass). The cases run on the shipped rules too: the 148 adult cases must all pass, and
  child cases may differ only by the AAP's earlier HPV and DTaP dose 4 dates.
- `aap-overrides.test.ts`: the AAP differences, the age-19 boundary, childhood doses read after 19, and adult
  forecasts equal to the CDC data's.
- `schedule-view.test.ts`: the three tabs, each adult lane walked through the engine, seasonal doses and their
  conditions, and the tags.
- `mockup-patients.test.ts`: readable hand tests for the mockup patients Maya and Leo and the Ottehr input rules.
- `dates.test.ts`: the CALCDT date rules.
