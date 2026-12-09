-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'GAME_VACANCY';

-- AlterTable
ALTER TABLE "game_participants" ADD COLUMN     "requestedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT;

-- AlterTable
ALTER TABLE "games" ADD COLUMN     "roomPin" TEXT,
ADD COLUMN     "teamApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vacancySerial" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "dedupeKey" TEXT;

-- CreateIndex
CREATE INDEX "games_roomPin_idx" ON "games"("roomPin");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_dedupeKey_key" ON "notifications"("userId", "dedupeKey");

