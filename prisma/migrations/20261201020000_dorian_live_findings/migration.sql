-- Encrypt draft stage findings in the existing private worker record.
ALTER TABLE "DorianFoundationCall" ADD COLUMN "analysisFindingsEnc" TEXT;
