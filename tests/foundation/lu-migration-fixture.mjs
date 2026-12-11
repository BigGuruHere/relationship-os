// Reuse the additive migration for disposable Foundation fixtures.
import { readFile } from 'node:fs/promises';
export const luMigrationPath =
	'prisma/migrations/20261111010000_lur2_private_understanding/migration.sql';
export async function applyLuMigration(db) {
	await db.exec(await readFile(luMigrationPath, 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261112070000_lu_failed_stage_review/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261116010000_dorian_foundation_calls/migration.sql', 'utf8'));
}

export async function applyDorianPhoneFirstMigration(db) {
	await db.exec(await readFile('prisma/migrations/20261124020000_dorian_phone_first/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261201010000_dorian_analysis_progress/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261201020000_dorian_live_findings/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261211010000_dorian_last_call_summary/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261211020000_dorian_outbound_calls/migration.sql', 'utf8'));
	await db.exec(await readFile('prisma/migrations/20261211030000_dorian_scheduled_callbacks/migration.sql', 'utf8'));
}
