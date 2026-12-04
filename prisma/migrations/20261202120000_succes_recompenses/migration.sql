-- Succès récompensés : bleu 500 Zeni, violet 1 000, or 1 500 et 2 Légendaires, nacre 2 500 et 3 Légendaires
-- (réglages achievements.rewards et achievements.rewardBoosterSlug). Réclamés sur /succes, un par un ou tous d'un coup.
-- Uniquement additive : les succès déjà débloqués ont "claimedAt" à NULL, donc tous réclamables (rétroactif), et la
-- version en ligne pendant le déploiement ignore la colonne. Seul le nouveau code écrit la raison ACHIEVEMENT.

-- AlterEnum
ALTER TYPE "CoinReason" ADD VALUE IF NOT EXISTS 'ACHIEVEMENT';

-- AlterTable
ALTER TABLE "UserAchievement" ADD COLUMN "claimedAt" TIMESTAMP(3);
