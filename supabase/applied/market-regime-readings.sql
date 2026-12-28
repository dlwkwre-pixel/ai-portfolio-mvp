-- Market City: keep the raw readings (yield curve %, HY OAS bp, breadth %, ...) behind each day's
-- regime so the city can show "spread 312 → 298 bp" style changes. Starts empty; no backfill.
-- Written by lib/market-data/regime-live.ts (saveRegimeSnapshot) in a separate update, so the app
-- works before and after this runs.
ALTER TABLE market_regime_snapshots ADD COLUMN IF NOT EXISTS readings jsonb;
