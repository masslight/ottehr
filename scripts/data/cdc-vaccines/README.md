# CDC vaccine code sets

This directory contains three data sets published by CDC for immunization coding and vaccine product identification:

- **CVX** codes identify the vaccine administered (`03` is MMR).
- **MVX** codes identify the vaccine manufacturer (`MSD` is Merck).
- **NDC** (National Drug Code) numbers identify drug packages. CDC's NDC crosswalk maps vaccine NDCs to CVX and MVX codes.

Three tables are generated from them. `CVX_VACCINES` lists the vaccines the immunization picker offers, and `MVX_MANUFACTURERS` the manufacturers that can be picked. `NDC_VACCINE_PRODUCTS` maps vaccine sale and use NDCs to the CVX and MVX codes CDC associates with them. One NDC can be associated with more than one CVX or MVX code.

| File           | Source                                                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cvx.txt`      | CVX code set: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/cvx.txt` (linked from [CDC's CVX page](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=cvx))                                       |
| `mvx.txt`      | MVX code set: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/mvx.txt` (linked from [CDC's MVX page](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=mvx))                                       |
| `ndc.txt`      | NDC crosswalk: `https://www2a.cdc.gov/vaccines/iis/iisstandards/downloads/NDC/get_all_ndc_display.txt` (the Flat File of [CDC's NDC Lookup Crosswalk](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=ndc)) |
| `sources.json` | For each file: its URL, the date it was downloaded, its size and SHA-256                                                                                                                                                     |

The source files are preserved exactly as downloaded from CDC. Never edit them or the generated tables by hand.

## Generated tables

`scripts/generate-vaccine-code-lists.ts` parses the files with `parseCdcCvx` / `parseCdcMvx` / `parseCdcNdc` (`packages/utils/lib/types/data/immunization/vaccine-codes.ts`) and writes `packages/utils/lib/types/data/immunization/*.generated.ts`. The tables hold what the parsers keep from CDC's rows, not the rows themselves.

| Table                            | Rows kept                                                          | Order                  |
| -------------------------------- | ------------------------------------------------------------------ | ---------------------- |
| `cvx-vaccines.generated.ts`      | status `Active`, non-vaccine `False`, not in `CVX_NOT_OFFERED`        | name                   |
| `mvx-manufacturers.generated.ts` | status `Active`                                                    | code                   |
| `ndc-vaccines.generated.ts`      | CVX code in `CVX_VACCINES`, `End Date` empty or >= `2024-01-01`      | sale NDC, then use NDC |

`CVX_NOT_OFFERED` lists active codes a practice would not stock (national stockpile, avian and Southern Hemisphere flu, self-administered nasal flu, the shortage-only yellow fever product). Names and notes are CDC's text, unedited.

The parsers validate the expected file structure and the fields required for generation. Invalid input is rejected before the tables are generated. `cvx.txt` (`code | short description | full name | notes | status | non-vaccine | last updated`) and `mvx.txt` (`code | manufacturer | notes | status | last updated`) have no header row. `ndc.txt` has one, and its columns are found by name.

### NDC crosswalk

The generated table includes records whose CVX code is in `CVX_VACCINES` and whose `End Date` is empty or on or after `2024-01-01`. This cutoff is Ottehr's policy for retaining packages that may still be in stock. It refers to the end of marketing, not lot expiration.

All distinct CVX and MVX associations that pass the filters are retained, including inactive MVX codes.

CDC distinguishes two types of NDC:

- **Sale NDC (UoS):** identifies the package as marketed and sold.
- **Use NDC (UoU):** identifies the primary package or component used at administration.

A sale NDC may have multiple use NDCs, and a use NDC may belong to multiple sale packages.

### NDC lookup

- Both 10- and 11-digit NDCs are supported, with or without hyphens.
- Lookup matches both sale and use NDCs.
- Unhyphenated 10-digit NDCs are evaluated against all three possible layouts. Conflicting candidate identifications remain unresolved.
- Identification is independent of the expected vaccine.
- A product may match multiple CVX codes (e.g. ENGERIX-B, CVX `43` and `44`).
- Manufacturer autofill requires an unambiguous, active MVX code. Conflicting, missing or inactive MVX codes do not prevent vaccine identification.
- The displayed NDC identifies the sale package when uniquely determined; otherwise, it reflects the matched NDC or original input. The user's input is never replaced.

Lookup operates on the filtered CDC snapshot, not the full FDA NDC Directory. An unresolved NDC is not necessarily invalid. A CVX match does not validate dosage, clinical indication or schedule.

## Commands

Run from the repo root.

```bash
npm run codes:vaccines:refresh   # download the three files from CDC, update sources.json, regenerate the tables
npm run codes:vaccines           # regenerate the tables from the committed files (after changing CVX_NOT_OFFERED or OLDEST_KEPT_SALE_END)
```

A refresh downloads, decodes and parses all three files before it writes any of them, so a download, decoding or parsing failure leaves every file as it was. Errors name the URL that failed to download or the file that failed to parse, with the row where there is one. It then writes the files and `sources.json` one after another, and regenerates the tables. This is not a transaction: a filesystem failure part-way can leave a partial update. A file whose SHA-256 has not changed keeps its `sources.json` entry.

Review the diff, then commit the files, `sources.json` and the tables together. Look out for new active codes a practice would not stock (add them to `CVX_NOT_OFFERED`) and for vaccines that dropped out of the list: an order placed with one keeps it, but a quick pick saved with one no longer fills in the vaccine.

## Test

`packages/utils/lib/types/data/immunization/vaccine-codes.test.ts` fails when a file here no longer matches its size and SHA-256 in `sources.json`, or a generated table no longer matches its file. These tests check the committed snapshot against itself. They download nothing, so they cannot tell whether CDC has published something newer: refresh before a release and whenever staff cannot find a vaccine.
