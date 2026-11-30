-- Vitrine libre (étape 19, docs/PLAN.md) : géométrie des cartes en vitrine, ornements, format de la toile, version de
-- la vitrine et composition d'une entrée de l'event. Géométrie en points de base de la toile (0 à 10 000 : centre x, y
-- et largeur w), rotation en degrés entiers, plan z partagé entre cartes et ornements (lib/showcase/free/model.ts).
-- Uniquement additive : la version en ligne pendant le déploiement l'ignore. Le déclencheur refuse une carte sans
-- géométrie dans une vitrine libre : après un retour arrière, l'ancien code (qui lirait FREE comme une grille et
-- resserrerait les cartes) échoue proprement au lieu d'effacer la composition.

-- CreateEnum
CREATE TYPE "OrnamentKind" AS ENUM ('TEXT', 'SEAL', 'WASHI', 'STICKER');

-- AlterTable
ALTER TABLE "Showcase" ADD COLUMN     "format" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ShowcaseItem" ADD COLUMN     "x" SMALLINT,
ADD COLUMN     "y" SMALLINT,
ADD COLUMN     "w" SMALLINT,
ADD COLUMN     "rot" SMALLINT,
ADD COLUMN     "z" SMALLINT,
ADD COLUMN     "mount" VARCHAR(32);

-- AlterTable
ALTER TABLE "ShowcaseEventEntry" ADD COLUMN     "composition" JSONB;

-- CreateTable
CREATE TABLE "ShowcaseOrnament" (
    "id" TEXT NOT NULL,
    "showcaseId" TEXT NOT NULL,
    "kind" "OrnamentKind" NOT NULL,
    "style" VARCHAR(32) NOT NULL,
    "text" VARCHAR(64),
    "x" SMALLINT NOT NULL,
    "y" SMALLINT NOT NULL,
    "w" SMALLINT NOT NULL,
    "rot" SMALLINT NOT NULL,
    "z" SMALLINT NOT NULL,
    "flip" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "textAt" TIMESTAMP(3),

    CONSTRAINT "ShowcaseOrnament_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShowcaseItem_showcaseId_z_key" ON "ShowcaseItem"("showcaseId", "z");

-- CreateIndex
CREATE UNIQUE INDEX "ShowcaseOrnament_showcaseId_z_key" ON "ShowcaseOrnament"("showcaseId", "z");

-- AddForeignKey
ALTER TABLE "ShowcaseOrnament" ADD CONSTRAINT "ShowcaseOrnament_showcaseId_fkey" FOREIGN KEY ("showcaseId") REFERENCES "Showcase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Modération des étiquettes saisies par les joueurs : les plus récentes d'abord (index partiel, propre à la migration)
CREATE INDEX "ShowcaseOrnament_text_recent_idx" ON "ShowcaseOrnament"("textAt" DESC, "id") WHERE "kind" = 'TEXT';

-- Format de la toile : identifiant « LxH » du registre du code (lib/showcase/free/formats.ts), pas une liste figée, pour
-- qu'un format ajouté (4x5…) ne demande pas de migration ; une vitrine libre a toujours un format
ALTER TABLE "Showcase" ADD CONSTRAINT "Showcase_format_check" CHECK ("format" IS NULL OR "format" ~ '^[1-9][0-9]?x[1-9][0-9]?$');
ALTER TABLE "Showcase" ADD CONSTRAINT "Showcase_free_format_check" CHECK ("layout" <> 'FREE' OR "format" IS NOT NULL);
ALTER TABLE "Showcase" ADD CONSTRAINT "Showcase_version_check" CHECK ("version" >= 0);

-- Carte en vitrine : géométrie entière ou absente (vitrine figée), jamais partielle ; bornes de la toile
ALTER TABLE "ShowcaseItem" ADD CONSTRAINT "ShowcaseItem_geometry_check" CHECK (num_nulls("x", "y", "w", "rot", "z", "mount") IN (0, 6));
ALTER TABLE "ShowcaseItem" ADD CONSTRAINT "ShowcaseItem_geometry_bounds" CHECK (
    "x" BETWEEN 0 AND 10000
    AND "y" BETWEEN 0 AND 10000
    AND "w" BETWEEN 1 AND 10000
    AND "rot" BETWEEN -180 AND 180
    AND "z" BETWEEN 1 AND 1000
    AND "mount" ~ '^[a-z0-9-]{1,32}$'
);

-- Ornement : bornes de la toile, style du registre ; un texte pour une étiquette ou un sceau, et pour eux seuls ; une
-- étiquette est datée (liste de modération)
ALTER TABLE "ShowcaseOrnament" ADD CONSTRAINT "ShowcaseOrnament_bounds" CHECK (
    "x" BETWEEN 0 AND 10000
    AND "y" BETWEEN 0 AND 10000
    AND "w" BETWEEN 1 AND 10000
    AND "rot" BETWEEN -180 AND 180
    AND "z" BETWEEN 1 AND 1000
    AND "style" ~ '^[a-z0-9-]{1,32}$'
);
ALTER TABLE "ShowcaseOrnament" ADD CONSTRAINT "ShowcaseOrnament_text_check" CHECK (("kind" IN ('TEXT', 'SEAL')) = ("text" IS NOT NULL));
ALTER TABLE "ShowcaseOrnament" ADD CONSTRAINT "ShowcaseOrnament_text_nonblank" CHECK ("text" IS NULL OR btrim("text") <> '');
ALTER TABLE "ShowcaseOrnament" ADD CONSTRAINT "ShowcaseOrnament_textAt_check" CHECK ("kind" <> 'TEXT' OR "textAt" IS NOT NULL);

-- Filet de sécurité : dans une vitrine libre, toute carte a sa géométrie (lib/showcase/free). Les écritures d'une
-- vitrine passent sous le verrou de la ligne User de son joueur (server/showcase/core.ts) : la disposition lue ici ne
-- change pas en même temps.
CREATE FUNCTION kiraku_showcase_free_geometry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."x" IS NULL AND EXISTS (SELECT 1 FROM "Showcase" WHERE "id" = NEW."showcaseId" AND "layout" = 'FREE') THEN
    RAISE EXCEPTION 'Carte sans géométrie dans la vitrine libre %', NEW."showcaseId" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER kiraku_showcase_free_geometry BEFORE INSERT OR UPDATE ON "ShowcaseItem" FOR EACH ROW EXECUTE FUNCTION kiraku_showcase_free_geometry();
