-- What testers add in dev mode is shown to testers and staff only. Every point added before this was a tester's.
ALTER TABLE community_pois ADD COLUMN tester INTEGER NOT NULL DEFAULT 1;
ALTER TABLE poi_reports ADD COLUMN tester INTEGER NOT NULL DEFAULT 0;
