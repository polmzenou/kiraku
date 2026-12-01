-- Éditions limitées des fêtes : raretés Noël (聖), Halloween (魔) et Pâques (卵), entre Légendaire et Mythique
-- (sortOrder 450), carte de base facultative. Poids 0 dans booster.rates : elles ne sortent que des sachets qui leur
-- donnent un poids propre (nouvelle colonne BoosterType.rateOverrides), jamais du Standard, des sachets scellés ni de la
-- pitié. Visuels en CSS sur data-rarity (appearance vide).
-- Migration additive : le code déjà déployé lit ces raretés comme des Légendaires (legacyBase) à poids 0 et ignore la
-- colonne. Les sachets des fêtes viennent de la graine (prisma/seed/booster-types.ts, deploy.sh --seed).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

INSERT INTO "RarityDefinition" ("key", "nameFr", "nameEn", "sortOrder", "seal", "appearance", "legacyBase", "variantRequired", "updatedAt") VALUES
  ('NOEL', 'Noël', 'Christmas', 450, '聖', '{}', 'LEGENDARY', false, CURRENT_TIMESTAMP),
  ('HALLOWEEN', 'Halloween', 'Halloween', 450, '魔', '{}', 'LEGENDARY', false, CURRENT_TIMESTAMP),
  ('PAQUES', 'Pâques', 'Easter', 450, '卵', '{}', 'LEGENDARY', false, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Réglages déjà enregistrés : on ajoute les trois raretés sans toucher aux valeurs existantes (la clé déjà là l'emporte).
-- Poids global : toujours 0 (le poids vient du sachet de la fête).
UPDATE "GameSetting" SET "value" = '{"NOEL":0,"HALLOWEEN":0,"PAQUES":0}'::jsonb || "value"
  WHERE "key" = 'booster.rates' AND jsonb_typeof("value") = 'object';
-- Recyclage : entre Légendaire et Mythique (95 Zeni avec les valeurs par défaut 40 et 150).
UPDATE "GameSetting" g SET "value" = jsonb_build_object('NOEL', s.v, 'HALLOWEEN', s.v, 'PAQUES', s.v) || g."value"
  FROM (
    SELECT "key", LEAST(ROUND((
      CASE WHEN jsonb_typeof("value"->'LEGENDARY') = 'number' THEN ("value"->>'LEGENDARY')::numeric ELSE 40 END
      + CASE WHEN jsonb_typeof("value"->'MYTHIC') = 'number' THEN ("value"->>'MYTHIC')::numeric ELSE 150 END) / 2)::int, 100000) AS v
    FROM "GameSetting" WHERE "key" = 'collection.recycleValues' AND jsonb_typeof("value") = 'object'
  ) s
  WHERE g."key" = s."key";
-- Passifs de combat : autant qu'une Légendaire.
UPDATE "GameSetting" g SET "value" = jsonb_build_object('NOEL', s.v, 'HALLOWEEN', s.v, 'PAQUES', s.v) || g."value"
  FROM (
    SELECT "key", LEAST(CASE WHEN jsonb_typeof("value"->'LEGENDARY') = 'number' THEN ("value"->>'LEGENDARY')::int ELSE 2 END, 7) AS v
    FROM "GameSetting" WHERE "key" = 'battle.keywordsByRarity' AND jsonb_typeof("value") = 'object'
  ) s
  WHERE g."key" = s."key";
-- Plafond de prix au Marché : celui de la Légendaire s'il existe (sinon le plafond général).
UPDATE "GameSetting" SET "value" = jsonb_strip_nulls(jsonb_build_object('NOEL', "value"->'LEGENDARY', 'HALLOWEEN', "value"->'LEGENDARY', 'PAQUES', "value"->'LEGENDARY')) || "value"
  WHERE "key" = 'market.maxPriceByRarity' AND jsonb_typeof("value") = 'object';
-- Cadeaux, échanges, annonces et casino : permis comme les autres raretés.
UPDATE "GameSetting" SET "value" = "value" || (
    SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) FROM unnest(ARRAY['NOEL', 'HALLOWEEN', 'PAQUES']) AS k WHERE NOT "value" ? k)
  WHERE "key" IN ('gifts.allowedRarities', 'trades.allowedRarities', 'listings.allowedRarities', 'casino.coinflip.allowedRarities')
    AND jsonb_typeof("value") = 'array';
-- Anti-doublons : seulement si la règle protège déjà les Mythiques (une liste vide veut dire règle coupée).
UPDATE "GameSetting" SET "value" = "value" || (
    SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) FROM unnest(ARRAY['NOEL', 'HALLOWEEN', 'PAQUES']) AS k WHERE NOT "value" ? k)
  WHERE "key" = 'booster.duplicateGuardRarities' AND jsonb_typeof("value") = 'array' AND "value" ? 'MYTHIC';
-- Prestige : les éditions des fêtes ne comptent pas pour l'accès (0 = ignorée).
UPDATE "GameSetting" SET "value" = '{"NOEL":0,"HALLOWEEN":0,"PAQUES":0}'::jsonb || "value"
  WHERE "key" = 'prestige.requiredCount' AND jsonb_typeof("value") = 'object';
-- Jamais : battle.ultimateRarities, prestige.printing.* (pas d'ulti ni de gravure pour les éditions des fêtes).

ALTER TABLE "BoosterType" ADD COLUMN IF NOT EXISTS "rateOverrides" JSONB NOT NULL DEFAULT '{}';

COMMIT;
