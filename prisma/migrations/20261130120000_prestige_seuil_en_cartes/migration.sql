-- Prestige : le seuil d'accès par rareté se règle en nombre de cartes distinctes (prestige.requiredCount), et non
-- plus en pourcentage des cartes publiées (prestige.requiredPercent).
-- Conversion sans changement de comportement : CEIL(publiées × % / 100) avec les cartes publiées au déploiement,
-- depuis le réglage enregistré, ou depuis les anciennes valeurs par défaut quand l'admin n'en avait pas.
-- Une rareté sans carte publiée vaut 0 (ignorée) : l'admin règle son nombre quand elle aura des cartes.
-- L'ancienne ligne reste pour la version encore en ligne pendant le déploiement ; le nouveau code ne la lit plus.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

INSERT INTO "GameSetting" ("key", "value", "updatedAt", "updatedBy")
SELECT 'prestige.requiredCount',
       COALESCE(jsonb_object_agg(p.rarity, LEAST(CEIL(COALESCE(c.n, 0) * p.pct / 100.0), 100000)::int), '{}'::jsonb),
       CURRENT_TIMESTAMP,
       NULL
FROM (
  SELECT e.key AS rarity, (e.value #>> '{}')::numeric AS pct
  FROM jsonb_each(COALESCE(
    (SELECT "value" FROM "GameSetting" WHERE "key" = 'prestige.requiredPercent' AND jsonb_typeof("value") = 'object'),
    '{"COMMON":85,"UNCOMMON":85,"RARE":85,"EPIC":80,"LEGENDARY":80,"MYTHIC":70,"BR":40,"AR":40,"VR":40,"GOLD":40,"MR":40,"XR":40}'::jsonb
  )) e
  WHERE jsonb_typeof(e.value) = 'number' AND (e.value #>> '{}')::numeric BETWEEN 0 AND 100
) p
LEFT JOIN (SELECT "rarityKey" AS rarity, count(*) AS n FROM "Card" WHERE status = 'PUBLISHED' GROUP BY 1) c ON c.rarity = p.rarity
ON CONFLICT ("key") DO NOTHING;

COMMIT;
