import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { StoryWorldEditor } from "@/components/admin/story/StoryWorldEditor";
import { Link } from "@/i18n/navigation";
import { requireAdmin } from "@/server/admin";
import { getRarityDefinitions } from "@/server/catalog/rarities";
import { lotOptions } from "@/server/economy/admin-queries";
import { boosterTypeOptions } from "@/server/expedition/admin-queries";
import { orderedKeys } from "@/lib/catalog/definitions";
import { adminStoryCharacters, adminStoryWorld, universeOptions } from "@/server/story/queries";

/** Éditeur d'un monde de l'histoire : réglages, fond, carte (points, tracés), contenu, ennemis et récompenses. */
export default async function AdminStoryWorldPage({ params }: PageProps<"/[locale]/admin/histoire/[id]">) {
  // Réservé aux admins complets (le rôle DEV n'y a pas accès)
  await requireAdmin();
  const [{ id }, t, locale] = await Promise.all([params, getTranslations("admin.story"), getLocale()]);
  const [data, definitions, universes, boosters, lots, characters] = await Promise.all([
    adminStoryWorld(id),
    getRarityDefinitions(),
    universeOptions(),
    boosterTypeOptions(locale),
    lotOptions(locale),
    adminStoryCharacters(),
  ]);
  if (!data) notFound();

  return (
    <div className="flex flex-col gap-4">
      <Link href="/admin/histoire" className="inline-flex min-h-11 items-center self-start text-sm text-link underline">
        {t("back")}
      </Link>
      <h2 className="font-heading text-2xl font-bold">{data.world.name.fr}</h2>
      <StoryWorldEditor
        world={data.world}
        nodes={data.nodes}
        edges={data.edges}
        completions={data.completions}
        rarities={orderedKeys(definitions)}
        universes={universes}
        boosters={boosters}
        lots={lots.map((l) => ({ id: l.id, name: l.active ? l.name : `${l.name} (${t("inactive")})` }))}
        characters={characters.map((c) => ({ id: c.id, name: c.name.fr }))}
        readOnly={false}
      />
    </div>
  );
}
