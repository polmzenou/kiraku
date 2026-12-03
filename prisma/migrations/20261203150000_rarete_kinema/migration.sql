-- Rareté Kinema (KR 映) : une variante entre Esprit et Xtreme Rare, SR < KR < XR (sortOrder 775).
-- Carte en pellicule : pleine carte, boucle vidéo MP4 (appearance.videoUrl) dans un cadre de film 35 mm (appearance.kinema).
-- Migration additive : le code déjà déployé lit KR comme une Mythique (legacyBase) et ignore les nouveaux champs.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

INSERT INTO "RarityDefinition" ("key", "nameFr", "nameEn", "sortOrder", "seal", "appearance", "legacyBase", "variantRequired", "updatedAt") VALUES
  ('KR', 'Kinema', 'Kinema', 775, '映', '{"fullArt":true,"kinema":true,"effects":[]}', 'MYTHIC', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Réglages déjà enregistrés : on ajoute KR sans toucher aux valeurs existantes (la clé déjà là l'emporte).
-- Poids : entre Esprit et XR, soit la moyenne arrondie au-dessus de leurs poids actuels (0 avec les valeurs par défaut).
-- Tant qu'aucune Kinema n'est publiée, ces tirages redescendent sur la rareté inférieure (repli du registre).
UPDATE "GameSetting" SET "value" = jsonb_build_object('KR', LEAST(CEIL((
    CASE WHEN jsonb_typeof("value"->'SR') = 'number' THEN ("value"->>'SR')::numeric ELSE 0 END
    + CASE WHEN jsonb_typeof("value"->'XR') = 'number' THEN ("value"->>'XR')::numeric ELSE 0 END) / 2)::int, 1000000)) || "value"
  WHERE "key" = 'booster.rates' AND jsonb_typeof("value") = 'object';
-- Recyclage : entre Esprit et XR (1 950 Zeni avec les valeurs par défaut).
UPDATE "GameSetting" SET "value" = jsonb_build_object('KR', LEAST(ROUND((
    COALESCE(("value"->>'SR')::numeric, 1650) + COALESCE(("value"->>'XR')::numeric, 2250)) / 2)::int, 100000)) || "value"
  WHERE "key" = 'collection.recycleValues' AND jsonb_typeof("value") = 'object';
-- Passifs : autant que l'Esprit ; XR garde le sien en plus.
UPDATE "GameSetting" SET "value" = jsonb_build_object('KR', LEAST(COALESCE(("value"->>'SR')::int, 3), 7)) || "value"
  WHERE "key" = 'battle.keywordsByRarity' AND jsonb_typeof("value") = 'object';
-- Plafond de prix : celui de l'Esprit s'il existe (sinon le plafond général).
UPDATE "GameSetting" SET "value" = jsonb_strip_nulls(jsonb_build_object('KR', "value"->'SR')) || "value"
  WHERE "key" = 'market.maxPriceByRarity' AND jsonb_typeof("value") = 'object';
-- Prestige : 10 cartes distinctes comme les autres variantes ; gravées comme XR (2 %, tirages de 25), si le réglage existe.
UPDATE "GameSetting" SET "value" = jsonb_build_object('KR', COALESCE("value"->'SR', '10'::jsonb)) || "value"
  WHERE "key" = 'prestige.requiredCount' AND jsonb_typeof("value") = 'object';
UPDATE "GameSetting" SET "value" = jsonb_strip_nulls(jsonb_build_object('KR', "value"->'XR')) || "value"
  WHERE "key" IN ('prestige.printing.chanceBp', 'prestige.printing.sizes') AND jsonb_typeof("value") = 'object';
UPDATE "GameSetting" SET "value" = "value" || '["KR"]'::jsonb
  WHERE "key" IN ('gifts.allowedRarities', 'trades.allowedRarities', 'listings.allowedRarities', 'casino.coinflip.allowedRarities')
    AND jsonb_typeof("value") = 'array' AND NOT "value" ? 'KR';
-- Anti-doublons : seulement si la règle protège déjà les Mythiques (une liste vide veut dire règle coupée).
UPDATE "GameSetting" SET "value" = "value" || '["KR"]'::jsonb
  WHERE "key" = 'booster.duplicateGuardRarities' AND jsonb_typeof("value") = 'array' AND "value" ? 'MYTHIC' AND NOT "value" ? 'KR';
-- Ultis : seulement si l'Esprit en a déjà un.
UPDATE "GameSetting" SET "value" = "value" || '["KR"]'::jsonb
  WHERE "key" = 'battle.ultimateRarities' AND jsonb_typeof("value") = 'array' AND "value" ? 'SR' AND NOT "value" ? 'KR';
COMMIT;
