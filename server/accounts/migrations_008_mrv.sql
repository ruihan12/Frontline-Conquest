-- 2026-12-23: the Arsenal item formerly sold under another name is the MRV; accounts that own it keep it.
UPDATE wallets SET unlocked = REPLACE(unlocked, '"scatter"', '"mrv"') WHERE unlocked LIKE '%"scatter"%';
