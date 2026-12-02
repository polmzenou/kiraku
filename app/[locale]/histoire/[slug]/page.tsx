import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { StoryMap } from "@/components/story/StoryMap";
import { Link } from "@/i18n/navigation";
import { isFrozen } from "@/lib/account/deletion";
import { abilityRules } from "@/lib/battle/config";
import { battleCtx, getDecks } from "@/server/battle/queries";
import { getSetting } from "@/server/settings";
import { getStoryMap } from "@/server/story/queries";
import { getCurrentUser } from "@/server/user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("story");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

/** Carte d'un monde de l'histoire. Un monde verrouillé ou coupé renvoie 404 (sauf aperçu admin). */
export default async function StoryWorldPage({ params }: PageProps<"/[locale]/histoire/[slug]">) {
  const [{ slug }, user, t, locale, enabled] = await Promise.all([params, getCurrentUser(), getTranslations("story"), getLocale(), getSetting("story.enabled")]);
  if (!user) {
    if (!enabled) notFound();
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }
  if (user.bannedAt || isFrozen(user)) notFound();
  const admin = user.role === "ADMIN";
  if (!enabled && !admin) notFound();
  const view = await getStoryMap(user.id, slug, locale, admin);
  if (!view || (!view.open && !admin)) notFound();
  const ctx = await battleCtx();
  const decks = user.isGuest ? [] : await getDecks(user.id, ctx.rules);

  return (
    <PageShell>
      <Link href="/histoire" className="inline-flex min-h-11 items-center self-start text-sm text-link underline">
        {t("backToChapters")}
      </Link>
      {(view.preview || !enabled) && (
        <p role="status" className="rounded-control border border-kin/60 bg-kin/10 p-3 text-sm font-bold text-kin">
          {t("previewBanner")}
        </p>
      )}
      <StoryMap view={view} decks={decks} abilities={abilityRules(ctx.rules)} canFight={!user.isGuest} />
    </PageShell>
  );
}
