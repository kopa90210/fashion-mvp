# Partnership demo catalog review

Read-only audit of confirmed curated items in the staging Supabase project on 2026-12-01. The catalog contains 222 rows across 65 feminine, 20 masculine and 137 shared items. All 222 have an image reference and a canonical category/role pairing. This review made no changes to rows, ownership links or storage.

| Finding | Observed evidence | Disposition |
| --- | --- | --- |
| Category and subtype disagreements | Bottoms include one backpack, two blankets and one knit dress. Outerwear includes one handbag. Tops include one jacket. | Review source photos and manifest metadata before proposing category and role changes. Reject household-item contamination only through a separate approved review. |
| Subtype vocabulary drift | Examples include singular and plural variants of sneaker and dress, lowercase and uppercase T-shirt, and both spaced and underscored forms. The wardrobe editing allowlist is narrower than the imported vocabulary. | Map explicit synonyms where the target is unambiguous. Review unsupported subtypes individually. |
| Presentation profile | The stored collection is available. Source presentation profile is not stored in the catalog row. The database alone cannot establish mismatches. | Compare manifest source path and profile with the stored collection. Keep shared items shared where evidence is ambiguous. |
| Color-family data | Weight keys contain values such as casual, sporty, trend_forward, vintage and seasons. Display shades also vary in spelling and separators. Application validation bounds numeric weights but does not enforce an exhaustive color family enum. | Define an approved mapping from the importer and source images before correcting. Do not infer a color from a style or season token. |
| Material evidence | 139 rows say unknown and 220 have empty material weights. The latter includes all 29 leather and all seven suede entries. There is one silk-like label. | Treat labels as observations until verified against a source. Preserve unknown where evidence is absent. |
| Image framing | Image references are present, but crop boxes are absent from all 222 curated rows. | Inspect contact sheets of authorized catalog thumbnails. Score garment fill, margins, contrast and clipping separately. |
| Duplicate candidates | Ten groups covering 24 rows share collection, category, normalized name and exact stored color JSON. | Compare images and source IDs. Keep possible size, color and style variants. |

## Reversible correction plan

1. Export a read-only snapshot keyed by garment ID with the reviewed fields, storage reference and ownership-link count. Keep source evidence and classification confidence alongside proposed values.
2. Review category and presentation candidates with a contact sheet and importer source manifests. Produce an ID-keyed list of approved before and after values. Leave ambiguous rows for review.
3. Dry-run the proposed field changes against local fixtures. Confirm category/role alignment, collection coverage and no changes to garment IDs, image paths or ownership references.
4. If a later change is approved, apply only reviewed fields with a condition that the original field values still match. Retain the inverse list as rollback. Recheck row and ownership counts and compare the staging collection menus.

App references include `src/lib/wardrobe/normalize.ts`, `src/lib/pipeline/validation.ts`, `src/lib/quiz/catalog-collection.ts` and `scripts/bootstrap_curated_catalog.py`.
