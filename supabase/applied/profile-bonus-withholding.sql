-- Federal withholding rate on the annual bonus (Planning → Overview → Annual bonus).
-- Run once in the Supabase SQL editor, then move this file to supabase/applied/.
--
--   bonus_fed_withholding_pct   % of the bonus withheld for federal income tax (27.3 = 27.3%).
--                               Null = the IRS flat supplemental rate, 22%. Some payrolls
--                               withhold more by combining the bonus with regular pay.

ALTER TABLE financial_profiles
  ADD COLUMN IF NOT EXISTS bonus_fed_withholding_pct NUMERIC CHECK (bonus_fed_withholding_pct BETWEEN 0 AND 60);
