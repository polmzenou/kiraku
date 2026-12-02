-- Super Encens : réservé aux joueurs d'au moins incense.super.minPrestige prestiges, un gagné tous les
-- incense.super.every Encens gagnés (rétroactif, calculé depuis BoosterOpening comme l'Encens).
-- Disponibles = gagnés + superIncenseBonus − superIncenseUsed. Colonnes avec valeur par défaut :
-- l'ancien code les ignore pendant le déploiement.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "superIncenseUsed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "superIncenseBonus" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "superIncenseUntil" TIMESTAMP(3);

ALTER TABLE "User" ADD CONSTRAINT "User_superIncenseUsed_check" CHECK ("superIncenseUsed" >= 0);

COMMIT;
