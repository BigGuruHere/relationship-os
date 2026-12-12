-- Callback custody follows the authorising conversation record.
CREATE TYPE "DorianScheduledCallbackState" AS ENUM ('PENDING', 'SCHEDULED', 'DIALLING', 'DISPATCHED', 'MISSED', 'FAILED', 'UNCONFIRMED');
CREATE TABLE "DorianScheduledCallback" (
  "id" TEXT NOT NULL,
  "sourceCallId" TEXT NOT NULL,
  "phoneChannelId" TEXT NOT NULL,
  "phoneChannelGeneration" INTEGER NOT NULL,
  "requestKey" TEXT NOT NULL,
  "scheduledAt" TIMESTAMPTZ(3) NOT NULL,
  "timeZone" TEXT NOT NULL,
  "state" "DorianScheduledCallbackState" NOT NULL DEFAULT 'PENDING',
  "dispatchStartedAt" TIMESTAMPTZ(3),
  CONSTRAINT "DorianScheduledCallback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DorianScheduledCallback_sourceCallId_fkey" FOREIGN KEY ("sourceCallId")
    REFERENCES "DorianFoundationCall"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DorianScheduledCallback_sourceCallId_key" ON "DorianScheduledCallback"("sourceCallId");
