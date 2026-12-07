-- Version 7: server-side replays (accounts/service.py replay_*). One file per match, shared by every owner;
-- owner_key is "a:<account id>" or "g:<guest key>". Accounts keep their newest 5, guests their newest 1.
CREATE TABLE IF NOT EXISTS replays (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, code CHAR(16) NOT NULL UNIQUE, match_id BIGINT UNSIGNED NULL, created_at DATETIME NOT NULL, size INT UNSIGNED NOT NULL, ticks INT UNSIGNED NOT NULL DEFAULT 0, map VARCHAR(64) NOT NULL, meta JSON NOT NULL, INDEX (match_id)) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS replay_refs (replay_id BIGINT UNSIGNED NOT NULL, owner_key VARCHAR(40) NOT NULL, PRIMARY KEY (replay_id, owner_key), INDEX (owner_key, replay_id), FOREIGN KEY (replay_id) REFERENCES replays(id) ON DELETE CASCADE) ENGINE=InnoDB;
UPDATE schema_version SET version = 7 WHERE version = 6;
