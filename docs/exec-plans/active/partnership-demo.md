# Partnership demo stabilization

Fix rejected valid outfit selections and make wardrobe and shopping evidence clear on mobile. Next.js owns wardrobe validation, private media and retailer offer verification. Reuse provider reservations, deterministic fallback, existing product eligibility and onboarding persistence. No database or worker changes.

1. Measure staging outcomes and inventory with read-only queries.
2. Validate and deduplicate owned looks, including persisted and fallback results.
3. Separate retailer verification from discovery and render verified details.
4. Refine mobile wardrobe presentation and onboarding labels.
5. Run regression tests and build. Hold Preview if deployment routing or environment isolation is unresolved.

Rollback is the previously tested candidate. Validate by comparing canonical outfit IDs, retailer evidence states, catalog counts and mobile control visibility.
