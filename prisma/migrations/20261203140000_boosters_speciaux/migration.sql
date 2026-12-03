-- Boosters prestige / gravés : donnés depuis l'admin seulement, un booster = une ligne. Tirage du booster garanti
-- de la rareté choisie ; la dernière carte sort avec le prestige (heritage) et la gravure réglés ici.
-- Nouvelle table : l'ancien code l'ignore pendant le déploiement.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateTable
CREATE TABLE "SpecialBooster" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "boosterTypeId" TEXT NOT NULL,
    "heritage" INTEGER NOT NULL DEFAULT 0,
    "printing" INTEGER,
    "serial" INTEGER,
    "adminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedAt" TIMESTAMP(3),
    "openingId" TEXT,

    CONSTRAINT "SpecialBooster_pkey" PRIMARY KEY ("id"),
    -- Prestige 0 à 5 (comme UserCard.heritage), tirage 1 à 999 (1000 est réservé aux bons 1/1), numéro 1 à 10 000
    -- et seulement avec un tirage ; un booster spécial a au moins un prestige ou une gravure
    CONSTRAINT "SpecialBooster_check" CHECK (
      "heritage" BETWEEN 0 AND 5
      AND ("printing" IS NULL OR "printing" BETWEEN 1 AND 999)
      AND ("serial" IS NULL OR ("printing" IS NOT NULL AND "serial" BETWEEN 1 AND 10000))
      AND ("heritage" > 0 OR "printing" IS NOT NULL)
      AND ("openingId" IS NULL OR "openedAt" IS NOT NULL)
    )
);

-- CreateIndex
CREATE INDEX "SpecialBooster_ownerId_openedAt_idx" ON "SpecialBooster"("ownerId", "openedAt");

-- CreateIndex
CREATE INDEX "SpecialBooster_boosterTypeId_idx" ON "SpecialBooster"("boosterTypeId");

-- AddForeignKey
ALTER TABLE "SpecialBooster" ADD CONSTRAINT "SpecialBooster_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpecialBooster" ADD CONSTRAINT "SpecialBooster_boosterTypeId_fkey" FOREIGN KEY ("boosterTypeId") REFERENCES "BoosterType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
