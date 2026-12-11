-- Existing calls have no generated handoff. The worker fills this for future eligible calls.
ALTER TABLE "DorianFoundationCall" ADD COLUMN "lastCallSummaryEnc" TEXT;
