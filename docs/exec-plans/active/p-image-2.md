# Outvira • P-Image-2 staging experiment

## Problem and user value
The last outfit took 212 s including 208 s for Gemini and produced two boot drafts. Compare four product views against real crops without increasing the number of owned items. This experiment measures image fidelity separately from segmentation latency.

## Scope and architecture
Existing Gemini masks → four masked categories in a white contact sheet → Pruna file upload → one p-image-2 prediction → split into four private alternate PNGs → existing draft review and explicit confirmation. No schema changes. Only an isolated consenting staging account is eligible. No shopper, billing or production changes.

With `PRUNA_OUTFIT_REFERENCE=source_photo`, the upload uses P-Image-2 directly on a resized, metadata-stripped copy of the outfit photo. Gemini requests descriptions and bounding boxes without segmentation masks. Boxes provide original review images and restrict the edit to outfits with one detection in each of the four supported categories. Other detected pieces keep their original crops. Retries and other accounts use standard Gemini extraction. P-Image-2 results still require explicit confirmation.

## Gates and security
Mock network and storage first. Before a live run, obtain permission to send the four crops to Pruna, review retention and location, and confirm API budget. A mask can include background or skin. Only use an operator-controlled account with consent for every test image. Do not use production photos. Validate latency, four distinct quadrants, color, print, identity and one pair of shoes. Reject swapped items manually. Monitor success and skipped grids, accepted items and additional latency. Keep closed until live tests pass.

Source-photo mode sends the outfit photo pixels, including any visible person or background. Confirm consent covers the entire photo. See [Pruna API terms §6](https://docs.api.pruna.ai/terms) and its [subprocessor list](https://docs.api.pruna.ai/terms-dpa) for retention and processing locations.

## Operator instructions
Use the [Pruna API](https://docs.pruna.ai/en/stable/docs_pruna_endpoints/performance_models/p-image-2.html) directly. The SovereignEG chat playground did not expose reference upload. A SovereignEG key cannot authenticate to Pruna.

1. Local paid smoke test only. Install ai_service/requirements.txt, inject PRUNA_API_KEY using a local secret manager, and set OUTVIRA_REFERENCE_DIR to a private directory outside the repo containing four reviewed transparent PNGs named outerwear.png, top.png, bottom.png and footwear.png. Then run the command below. It sends one sheet to Pruna, bills one quality prediction at 1 MP if accepted, and writes the tiles to pytest's private temporary directory. Remove them after inspection. Do not run with customer data.

   `OUTVIRA_LIVE_GRID=consented-test python -m pytest -qs ai_service/tests/test_p_image.py::test_live_grid`

2. Only after manual review, deploy this exact branch to the staging web and Python services. Keep OUTFIT_PROVIDER=gemini. Set PRUNA_API_KEY and PRUNA_DEMO_USER_ID (consenting test account UUID) on the staging worker only. Use a new photo showing all four categories. The first claim is eligible. Requeuing an existing job skips the edit. Unset PRUNA_DEMO_USER_ID and restart to disable. Unset the key when finished.
3. Check p_image_completed, p_image_grid_skipped or p_image_fallback. Timeout or malformed output returns the source crops. No retries for this prediction. The worker uses 15s network inactivity timeouts per operation. A timeout can still incur a fee. Any new photo submitted by the allowlisted tester can incur a new fee. No public URLs or database migrations.
4. Original crops stay selected by default. Compare before saving. Only an identical shoe description is consolidated in the opted-in flow, keeping the highest-confidence crop. Grid validation checks geometry and exact duplicate pixels, not semantic identity. Reject details that changed. The provider may retain uploads subject to its policy. Review that policy before enabling. This change does not shorten the Gemini step.
5. To verify the source-photo flow in the app, deploy the PR revision to the isolated Render staging worker and set `PRUNA_OUTFIT_REFERENCE=source_photo` with the direct Pruna key and consenting staging user ID from step 2. Submit a fresh upload from that account. If P-Image-2 fails, review still gets the private original bounding-box crops. Unset `PRUNA_OUTFIT_REFERENCE` to return to the crop-sheet experiment, or unset `PRUNA_DEMO_USER_ID` to stop all Pruna calls. Gemini location latency and full upload latency must be measured on staging before making a speed claim.
