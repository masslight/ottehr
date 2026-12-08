# CDC vaccine code sets

The immunization picker offers every vaccine in `CVX_VACCINES`, `MVX_MANUFACTURERS` lists the vaccine manufacturers, and `NDC_VACCINE_PRODUCTS` says which box (NDC) is which vaccine from which manufacturer. The three tables are generated from the three files CDC publishes, kept here exactly as CDC serves them (UTF-8 with BOM, CRLF line endings).

| File                 | Source                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cvx.txt`            | CVX code set: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/cvx.txt` (linked from [CDC's CVX page](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=cvx))                     |
| `mvx.txt`            | MVX code set: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/mvx.txt` (linked from [CDC's MVX page](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=mvx))                     |
| `cdc-ndc-lookup.txt` | NDC crosswalk: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/NDC/get_all_ndc_display.txt` (linked from [CDC's NDC page](https://www2a.cdc.gov/vaccines/iis/iisstandards/ndc_tableaccess.asp)) |
| `sources.json`       | For each file: its URL, the date it was downloaded, its size and SHA-256                                                                                                                                   |

Never edit these files or the generated tables by hand.

## Generated tables

`scripts/generate-vaccine-code-lists.ts` parses the files with `parseCdcCvx` / `parseCdcMvx` / `parseCdcNdcLookup` (`packages/utils/lib/types/data/immunization/vaccine-codes.ts`) and writes `packages/utils/lib/types/data/immunization/*.generated.ts`.

| Table                            | Rows kept                                                                                                                            | Order                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `cvx-vaccines.generated.ts`      | status `Active`, non-vaccine `False`, not in `CVX_NOT_OFFERED`                                                                       | name                   |
| `mvx-manufacturers.generated.ts` | status `Active`                                                                                                                      | code                   |
| `ndc-vaccines.generated.ts`      | boxes of a vaccine in `cvx-vaccines.generated.ts` whose sale has not ended, or ended on or after `NDC_KEEP_ENDED_SINCE` (2024-01-01) | sale NDC, then use NDC |

`CVX_NOT_OFFERED` lists active codes a practice would not stock (national stockpile, avian and Southern Hemisphere flu, self-administered nasal flu, the shortage-only yellow fever product). Names and notes are CDC's text, unedited.

The parsers check every row (`cvx.txt`: `code | short description | full name | notes | status | non-vaccine | last updated`; `mvx.txt`: `code | manufacturer | notes | status | last updated`, no header row) and fail on anything else, so an error page or a changed layout never reaches the tables.

`cdc-ndc-lookup.txt` is different: it has a header row and quoted cells, one row per sale NDC and use NDC pair. `parseCdcNdcLookup` reads the columns by name (`Sale NDC11`, `Sale Proprietary Name`, `Sale Labeler`, `End Date`, `Use NDC11`, `CVX Code`, `MVX Code`) and fails when one is missing. A box is kept under its sale NDC (the carton) and its use NDC (the vial or syringe), both 11 digits written 5-4-2. `findNdcVaccineProduct` (`vaccine-lookup.ts`) finds a box by either one, however the NDC is typed: 10 or 11 digits, with or without hyphens.

The NDC table depends on the CVX table, so the three files are always parsed together. A vaccine that drops out of `cvx-vaccines.generated.ts` (inactive at CDC, or added to `CVX_NOT_OFFERED`) takes its boxes out of the NDC table with it.

Two known gaps in the NDC table as of the 2026-11-20 download:

- Two rows (sale NDC `51285-0138-50`, Adenovirus Type 4 and Type 7) name manufacturer `BRR` (Barr Laboratories), which is `Inactive` in `mvx.txt` and so not in `MVX_MANUFACTURERS`. The lookup finds the box but cannot pick a manufacturer for it.
- CVX `308` (COVID-19, Pfizer 6 months through 4 years) is `Inactive` in `cvx.txt`, so its two boxes sold into 2024 and 2025 (`59267-4315-02`, `59267-4426-02`) are not in the table and are not recognized.

## Commands

Run from the repo root.

```bash
npm run codes:vaccines:refresh   # download the three files from CDC, update sources.json, regenerate the tables
npm run codes:vaccines           # regenerate the tables from the committed files (after changing CVX_NOT_OFFERED or NDC_KEEP_ENDED_SINCE)
```

A refresh downloads all three files and writes nothing if any of them does not parse. It leaves a file's `sources.json` entry alone when CDC has published nothing new. Review the diff, then commit the files, `sources.json` and the tables together. Look out for new active codes a practice would not stock (add them to `CVX_NOT_OFFERED`) and for vaccines that dropped out of the list: an order placed with one keeps it, but a quick pick saved with one no longer fills in the vaccine.

## Test

`packages/utils/lib/types/data/immunization/vaccine-codes.test.ts` fails when a file here no longer matches its size and SHA-256 in `sources.json`, or a generated table no longer matches its file. It does not download anything, so it cannot tell that CDC has published a newer file: refresh before a release and whenever staff cannot find a vaccine.
