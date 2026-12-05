-- Éditions gravées : un numéro qui n'est plus porté par aucun exemplaire revient dans son tirage et peut ressortir d'un
-- booster (gravée recyclée, retirée par l'équipe, gravure changée depuis l'admin). Une gravée consacrée au sanctuaire
-- garde son numéro : il reste sorti.
-- Le déclencheur ne laisse donc plus seulement avancer le tirage : taille, carte et tirage restent figés, chaque numéro
-- reste dans le tirage et une seule fois, et un numéro ne quitte « taken » que s'il n'est ni sur un exemplaire ni au
-- sanctuaire. Migration compatible avec le code déjà déployé, qui ne fait qu'ajouter des numéros.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION cardprinting_forward_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."cardId" <> OLD."cardId" OR NEW."printing" <> OLD."printing" OR NEW."size" <> OLD."size" THEN
      RAISE EXCEPTION 'CardPrinting: la taille, la carte et le tirage sont figés' USING ERRCODE = 'check_violation';
    END IF;
    -- Un numéro rendu au tirage ne doit plus être porté : ni par un exemplaire, ni par une carte consacrée
    IF EXISTS (
      SELECT 1 FROM unnest(OLD."taken") AS n
      WHERE n <> ALL (NEW."taken")
        AND (
          EXISTS (SELECT 1 FROM "UserCard" uc WHERE uc."cardId" = NEW."cardId" AND uc."printing" = NEW."printing" AND uc."serial" = n)
          OR EXISTS (SELECT 1 FROM "ConsecratedCard" cc WHERE cc."cardId" = NEW."cardId" AND cc."printing" = NEW."printing" AND cc."serial" = n)
        )
    ) THEN
      RAISE EXCEPTION 'CardPrinting: un numéro encore porté ne revient pas au tirage' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW."taken") AS n WHERE n IS NULL OR n < 1 OR n > NEW."size")
    OR EXISTS (SELECT 1 FROM unnest(NEW."taken") AS n GROUP BY n HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'CardPrinting: numéro hors du tirage ou en double' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- Numéros déjà libres (recyclés, retirés ou regravés avant cette migration) : rendus à leur tirage. L'ordre de sortie
-- des numéros restants est gardé.
UPDATE "CardPrinting" cp
SET "taken" = kept."taken", "issued" = cardinality(kept."taken")
FROM (
  SELECT p."cardId", p."printing",
    ARRAY(
      SELECT t.n FROM unnest(p."taken") WITH ORDINALITY AS t(n, i)
      WHERE EXISTS (SELECT 1 FROM "UserCard" uc WHERE uc."cardId" = p."cardId" AND uc."printing" = p."printing" AND uc."serial" = t.n)
         OR EXISTS (SELECT 1 FROM "ConsecratedCard" cc WHERE cc."cardId" = p."cardId" AND cc."printing" = p."printing" AND cc."serial" = t.n)
      ORDER BY t.i
    )::int[] AS "taken"
  FROM "CardPrinting" p
) kept
WHERE cp."cardId" = kept."cardId" AND cp."printing" = kept."printing" AND cp."taken" IS DISTINCT FROM kept."taken";

COMMIT;
