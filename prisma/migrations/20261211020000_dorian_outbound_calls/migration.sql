-- Bind outbound client data before ElevenLabs assigns its conversation ID.
ALTER TABLE "DorianFoundationCall" ADD COLUMN "outboundReference" TEXT;
CREATE UNIQUE INDEX "DorianFoundationCall_outboundReference_key" ON "DorianFoundationCall"("outboundReference");
