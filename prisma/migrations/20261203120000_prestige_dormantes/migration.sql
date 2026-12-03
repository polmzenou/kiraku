-- Refonte du prestige : cartes Prestige actives, dormantes ou libérées, sceaux de libération, albums gardés au passage.
-- Carte Prestige = exemplaire avec un niveau (heritage > 0) et sans édition gravée (printing nul). Elle est ACTIVE
-- (choisie au passage, cessible), DORMANT (incessible : ni vente, ni annonce, ni échange, ni cadeau, ni casino) ou
-- RELEASED (libérée par un sceau, cessible tant qu'on la garde). Ordinaires et gravées, même avec un niveau : FREE.
-- La colonne a une valeur par défaut constante : la table UserCard n'est pas réécrite. La CHECK est posée NOT VALID
-- (aucun parcours de la table sous verrou exclusif) et validée par la migration suivante, sous un verrou qui laisse
-- le jeu lire et écrire.
-- Ancien code encore en ligne pendant la bascule ou après un retour arrière : son passage échoue sur
-- PrestigeCycle.seals (tout est annulé), la cession d'une dormante est refusée par le déclencheur ou la CHECK sans
-- rien déplacer, une active ou une libérée cédée arrive dormante.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TYPE "CopyTradeState" AS ENUM ('FREE', 'ACTIVE', 'DORMANT', 'RELEASED');
ALTER TABLE "UserCard" ADD COLUMN "tradeState" "CopyTradeState" NOT NULL DEFAULT 'FREE';

-- Reprise, 1 : cartes Prestige gardées par leur détenteur. Les 20 premières de chaque joueur (niveau décroissant, puis
-- les plus anciennes) deviennent actives. Au-delà, dormantes, sauf celles déjà en vente, misées ou promises (annonce
-- ouverte, offre en attente, proposition d'échange en attente qui les désigne) : libérées, pour que l'engagement
-- en cours puisse être tenu.
UPDATE "UserCard" uc
SET "tradeState" = CASE
    WHEN k.n <= 20 THEN 'ACTIVE'
    WHEN uc.status IN ('AUCTION', 'CASINO')
      OR EXISTS (SELECT 1 FROM "TradeListing" l WHERE l."userCardId" = uc.id AND l.status = 'OPEN')
      OR EXISTS (SELECT 1 FROM "ListingOffer" o WHERE o."userCardId" = uc.id AND o.status = 'PENDING')
      OR EXISTS (
        SELECT 1 FROM "TradeOffer" t JOIN "Trade" tr ON tr.id = t."tradeId"
        WHERE t."userCardId" = uc.id AND tr.status = 'PENDING'
      ) THEN 'RELEASED'
    ELSE 'DORMANT'
  END::"CopyTradeState"
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "ownerId" ORDER BY heritage DESC, "obtainedAt", id) AS n
  FROM "UserCard"
  WHERE heritage > 0 AND printing IS NULL AND "keptByOwner" > 0
) k
WHERE uc.id = k.id;

-- Reprise, 2 : cartes Prestige reçues d'un autre joueur (pas encore gardées par leur détenteur) : libérées
UPDATE "UserCard" SET "tradeState" = 'RELEASED'
WHERE heritage > 0 AND printing IS NULL AND "keptByOwner" = 0;

-- FREE exactement pour les ordinaires et les gravées ; une dormante n'est jamais en vente ni misée au casino
ALTER TABLE "UserCard" ADD CONSTRAINT "UserCard_trade_state_check" CHECK (
  ("tradeState" = 'FREE') = ("heritage" = 0 OR "printing" IS NOT NULL)
  AND NOT ("tradeState" = 'DORMANT' AND "status" IN ('AUCTION', 'CASINO'))
) NOT VALID;

-- Filet de sécurité pour tout chemin, ancien code compris (le chemin normal est moveCopy, server/collection/transfer.ts).
-- Changement de main : une dormante est refusée ; sinon « gardée par son propriétaire » repart de zéro et la carte
-- arrive dormante. Puis l'état suit le niveau et l'édition : ordinaire ou gravée → FREE ; carte Prestige encore FREE
-- (nouvelle, ou ordinaire qui prend un niveau) → DORMANT. Un état choisi (ACTIVE, RELEASED) est gardé.
-- Remplace usercard_reset_kept (20261118120000_prestige_copies), qui ne faisait que la remise à zéro.
DROP TRIGGER usercard_reset_kept ON "UserCard";
DROP FUNCTION usercard_reset_kept();
CREATE FUNCTION usercard_copy_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."ownerId" IS DISTINCT FROM OLD."ownerId" THEN
    IF OLD."tradeState" = 'DORMANT' THEN
      RAISE EXCEPTION 'carte Prestige dormante : l''exemplaire % ne change pas de main', OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
    NEW."keptByOwner" := 0;
    NEW."tradeState" := 'DORMANT'::"CopyTradeState";
  END IF;
  IF NEW."heritage" = 0 OR NEW."printing" IS NOT NULL THEN
    NEW."tradeState" := 'FREE'::"CopyTradeState";
  ELSIF NEW."tradeState" = 'FREE' THEN
    NEW."tradeState" := 'DORMANT'::"CopyTradeState";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER usercard_copy_state BEFORE INSERT OR UPDATE OF "ownerId", "heritage", "printing", "tradeState" ON "UserCard"
  FOR EACH ROW EXECUTE FUNCTION usercard_copy_state();

-- Sceaux de libération disponibles, rétroactifs : 2 par passage déjà fait
ALTER TABLE "User" ADD COLUMN "releaseSeals" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD CONSTRAINT "User_releaseSeals_check" CHECK ("releaseSeals" >= 0);
UPDATE "User" SET "releaseSeals" = 2 * prestige WHERE prestige > 0;

-- Sceaux donnés par chaque passage : 2 pour les cycles déjà passés. Sans défaut : l'ancien code de passage, qui ne
-- l'écrit pas, échoue (NOT NULL) et tout son passage est annulé.
ALTER TABLE "PrestigeCycle" ADD COLUMN "seals" INTEGER;
UPDATE "PrestigeCycle" SET "seals" = 2;
ALTER TABLE "PrestigeCycle" ALTER COLUMN "seals" SET NOT NULL;
ALTER TABLE "PrestigeCycle" ADD CONSTRAINT "PrestigeCycle_seals_check" CHECK ("seals" >= 0);

-- Carte possédée lors d'un passage : elle reste dans les albums. Reprise volontairement large : toute découverte
-- antérieure au dernier passage du joueur (y compris une carte revendue avant ce passage).
ALTER TABLE "Discovery" ADD COLUMN "albumAt" TIMESTAMP(3);
UPDATE "Discovery" d SET "albumAt" = u."prestigedAt"
FROM "User" u
WHERE u.id = d."userId" AND u."prestigedAt" IS NOT NULL AND d."createdAt" <= u."prestigedAt";

-- Les places gardées au passage deviennent des améliorations : même nombre que le réglage enregistré, s'il y en a un
INSERT INTO "GameSetting" ("key", "value", "updatedAt", "updatedBy")
SELECT 'prestige.upgradeSlots', "value", CURRENT_TIMESTAMP, NULL
FROM "GameSetting" WHERE "key" = 'prestige.keepSlots'
ON CONFLICT ("key") DO NOTHING;

COMMIT;
