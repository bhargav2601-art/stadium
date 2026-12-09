-- AlterTable
ALTER TABLE "admin_audit_logs" ADD COLUMN     "afterState" JSONB,
ADD COLUMN     "beforeState" JSONB,
ADD COLUMN     "ipAddress" TEXT;

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "deactivatedReason" TEXT,
ADD COLUMN     "deskPaymentAuthorized" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "admin_audit_logs_actorId_createdAt_idx" ON "admin_audit_logs"("actorId", "createdAt");
