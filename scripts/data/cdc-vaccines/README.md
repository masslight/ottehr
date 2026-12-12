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

The `.txt` files are CDC's downloads byte for byte; only `ndc.txt` is saved under a shorter name. `.gitattributes` keeps Git from changing their line endings. Never edit them or the generated tables by hand.

## Generated tables

`scripts/generate-vaccine-code-lists.ts` parses the files with `parseCdcCvx` / `parseCdcMvx` / `parseCdcNdc` (`packages/utils/lib/types/data/immunization/vaccine-codes.ts`) and writes `packages/utils/lib/types/data/immunization/*.generated.ts`. The tables hold what the parsers keep from CDC's rows, not the rows themselves.

| Table                            | Rows kept                                                                 | Order                  |
| -------------------------------- | ------------------------------------------------------------------------- | ---------------------- |
| `cvx-vaccines.generated.ts`      | status `Active`, non-vaccine `False`, not in `CVX_NOT_OFFERED`            | name                   |
| `mvx-manufacturers.generated.ts` | status `Active`                                                           | code                   |
| `ndc-vaccines.generated.ts`      | CVX code in `CVX_VACCINES`, and no End Date or one on or after 2024-01-01 | sale NDC, then use NDC |

`CVX_NOT_OFFERED` lists active codes a practice would not stock (national stockpile, avian and Southern Hemisphere flu, self-administered nasal flu, the shortage-only yellow fever product). Names and notes are CDC's text, unedited.

The parsers validate the expected file structure and the fields required for generation. Invalid input is rejected before the tables are generated. `cvx.txt` (`code | short description | full name | notes | status | non-vaccine | last updated`) and `mvx.txt` (`code | manufacturer | notes | status | last updated`) have no header row. `ndc.txt` has one, and its columns are found by name.

### NDC crosswalk

`parseCdcNdc` reads `Sale NDC11`, `Sale Proprietary Name`, `End Date`, `Use NDC11`, `CVX Code` and `MVX Code`. It fails when a column is missing, a row is malformed or an End Date is not a calendar date (`02/30/2025`, `02/29/2025`). It keeps each distinct combination of sale NDC, use NDC, product name, CVX and MVX that passes the filters, as `{ saleNdc, useNdc, name, cvx, mvx }`, with NDCs and codes as text, leading zeroes included. The other columns, such as Sale Labeler, dates and GTINs, are not kept. When CDC lists an NDC under several CVX or MVX codes, every combination is kept; the table does not choose between them.

A record is kept when:

- its CVX code is in `CVX_VACCINES`. When a CVX code is removed from `CVX_VACCINES`, the NDC records associated with that code are excluded. An NDC may remain in the table if it has another retained CVX association. CVX `308` is inactive, so its packages `59267-4315-02` and `59267-4426-02` are left out.
- its End Date is empty or on or after 2024-01-01 (`OLDEST_KEPT_SALE_END`). This cutoff is Ottehr's rule, not CDC's: it keeps packages that may still be in stock and drops long-discontinued ones. The End Date is when the unit-of-sale package stopped being marketed, not when a vaccine lot expires.

CDC's [NDC crosswalk tables](https://www2a.cdc.gov/vaccines/iis/iisstandards/ndc_crosswalk.asp) distinguish two NDCs:

- **Sale NDC** (Unit of Sale, UoS): the NDC of the package as marketed and sold, usually the outer package.
- **Use NDC** (Unit of Use, UoU): the NDC of the primary package, or of the individual component, used at administration.

They are not one-to-one. A use NDC can be in several packages: Trumenba's `00005-0100-01` is in `00005-0100-02`, `-05` and `-10`. A package with several components may have a separate use NDC for each component: PENBRAYA `00069-0600-01`. A package without a separate use NDC is listed with its sale NDC as both. An NDC can also be one package's sale NDC and another's use NDC: Hiberix `58160-0816-05`.

### Identifying an NDC

`identifyNdcVaccine` (`vaccine-lookup.ts`) says what an NDC is according to `NDC_VACCINE_PRODUCTS`, as `{ displayNdc, saleNdcs, name, cvxCodes, mvx }`, or returns nothing.

1. **Spellings.** An NDC typed with 11 digits (`5-4-2`) or hyphenated 10 digits (`4-4-2`, `5-3-2`, `5-4-1`) is one 11-digit NDC: the short segment is padded. Ten bare digits could be any of the three layouts, so they are three candidate NDCs.
2. **Each candidate on its own.** The records whose sale or use NDC is the candidate must have one product name, and every sale NDC among them the same CVX codes. Otherwise Ottehr treats the candidate as unresolved. That does not mean the records describe different medical products, only that they do not agree on one.
3. **Candidates together.** Candidates with no matching records are ignored. If any candidate has conflicting records and is therefore ambiguous, the entire lookup is unresolved. A single successfully identified candidate is sufficient. When several candidates are identified, they must agree on the product name, CVX codes and MVX codes. Otherwise, the lookup is unresolved. CVX codes from different candidates are never combined.

The expected vaccine (the one ordered or received) is never used to settle which product an NDC is: an NDC is the same product whatever it is compared with. The result does not depend on the order of the records or of the candidates.

All of this is decided against the filtered local snapshot, not the full FDA NDC Directory. An NDC that is not identified may still be valid: a vaccine the filters left out, a product missing from this snapshot, a non-vaccine, or ten digits that could be two products here. As of the 2026-12-10 download, `5063200101` could be JYNNEOS (`50632-0001-01`, CVX `206`) or RabAvert (`50632-0010-01`, CVX `176`), so it is not identified, whichever of the two is expected. Typed with hyphens, each is identified.

**Several CVX codes.** CDC maps some NDCs to more than one CVX code. ENGERIX-B (`58160-0821-11`, `-34`, `-52`) is mapped to both `43` (Hep B, adult) and `44` (Hep B, high-dosage, dialysis or IC). The notes for CVX 44 in [CDC's CVX code set](https://www2a.cdc.gov/vaccines/iis/iisstandards/vaccines.asp?rpt=cvx) explain that NDCs used for both regular and dialysis/IC high-dosage schedules are mapped to both codes. It is identified with `cvxCodes: ['43', '44']`. `compareNdcVaccine` matches when the expected CVX is one of the codes, mismatches when it is none of them, and says neither without an expected CVX. A match only means the NDC is compatible with that CVX in the crosswalk; it does not validate dosage, clinical indication, patient eligibility or schedule. `ndcVaccineName` names a product with one CVX code by that vaccine (`MMR`), and one with several by its product name (`ENGERIX-B`).

**Manufacturer.** `mvx` is set when every record of the identified product has the same MVX code; conflicting codes, or a record without one, leave it out. `mvx` can be an inactive code, which is not a manufacturer that can be picked: `getMvxManufacturer` finds only the active manufacturers of `MVX_MANUFACTURERS`, so an inactive code is never filled in. The Sale Labeler column is not used in place of the manufacturer. Adenovirus Type 4 and Type 7 (`51285-0138-50`, CVX `143`, use NDCs `51285-0174-02` and `51285-0175-02`) is listed under both `BRR` (Barr Laboratories, inactive) and `TVA` (TEVA, active). It is identified and compared by CVX `143`, without `mvx`. Choosing `TVA` because it is the active code would be a guess; Ottehr's conservative policy leaves the manufacturer to staff.

**Display NDC.** `displayNdc` is the NDC that lookup information and warning messages show. It is not necessarily what was typed, nor a uniquely identified package, and it never replaces the NDC typed in a field.

| The NDC typed is                                                     | `displayNdc`                                                   |
| -------------------------------------------------------------------- | -------------------------------------------------------------- |
| a sale NDC, even when it is also another package's use NDC           | that sale NDC                                                  |
| a use NDC in one package                                             | that package's sale NDC                                        |
| a use NDC in several packages                                        | the use NDC: which package it came from is not known           |
| ten bare digits that are the same product under different candidates | the digits as typed, unless every candidate shows the same NDC |

`saleNdcs` lists every package the NDC can be.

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

To verify the tables, regenerate them, check that the generated tables did not change, and run the tests:

```bash
npm run codes:vaccines
git status --short -- 'packages/utils/lib/types/data/immunization/*.generated.ts'
cd packages/utils && npx vitest run lib/types/data/immunization
```
