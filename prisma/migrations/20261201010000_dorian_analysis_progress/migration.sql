-- Private operator-facing status contains fixed stage labels and error codes only.
ALTER TABLE "DorianFoundationCall"
ADD COLUMN "analysisStage" TEXT,
ADD COLUMN "analysisIssue" TEXT;
