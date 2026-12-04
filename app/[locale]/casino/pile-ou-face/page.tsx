import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { CoinFlipSalon } from "@/components/casino/CoinFlipSalon";
import { PreviewBanner } from "@/components/casino/PreviewBanner";
import { PageShell } from "@/components/PageShell";
import { redirect } from "@/i18n/navigation";
import { isFrozen } from "@/lib/account/deletion";
import { parseSalonParams } from "@/lib/casino/params";
import { casinoTiers } from "@/lib/casino/tiers";
import { getRarityDefinitions } from "@/server/catalog/rarities";
import { getRevealedRarities } from "@/server/catalog/queries";
import { onlyRevealed } from "@/lib/catalog/visible-rarities";
import { mineSignature } from "@/lib/casino/view";
import type { CasinoActionError } from "@/server/actions/casino";
import { sweepCasinoWith } from "@/server/casino/coinflip-core";
import { playBlockFor } from "@/server/casino/deps";
import { casinoPulse, casinoView, listHistory, listLobby, listMyTables, myTablesState, pendingReplays } from "@/server/casino/queries";
import { prisma } from "@/server/db";
import { pushLater } from "@/server/push/send";
import { rateLimit } from "@/server/ratelimit";
import { getCurrentUser } from "@/server/user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("casino");
  return { title: t("salon.title"), robots: { index: false, follow: false } };
}

/** Salon du pile ou face : tables ouvertes, mes tables et invitations, historique ; « Poser une carte ». */
export default async function CoinFlipSalonPage({ searchParams }: PageProps<"/[locale]/casino/pile-ou-face">) {
  const [user, locale] = await Promise.all([getCurrentUser(), getLocale()]);
  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }
  const view = await casinoView(user.role);
  if (!view.access.canEnter) return redirect({ href: "/casino", locale });

  const { rules } = view;
  const [definitions, revealed] = await Promise.all([getRarityDefinitions(), getRevealedRarities().catch(() => null)]);
  // Anti-spoil : une rareté sans carte sortie n'a ni palier ni mention dans le salon
  const allowed = onlyRevealed(rules.coinflip.allowedRarities, (r) => r, revealed);
  const tiers = casinoTiers(definitions, allowed).map((x) => ({ ...x, key: x.rarities[0] }));
  const params = parseSalonParams(await searchParams, tiers.map((x) => x.key));
  const member = !user.isGuest && !user.bannedAt && !isFrozen(user);
  const tab = member ? params.tab : "tables";
  const tierOrder = tiers.find((x) => x.key === params.tier)?.order ?? null;

  // Revanche : l'adversaire d'une table jouée par le joueur devient la réservation proposée
  let reserveFor = params.reserveFor;
  if (params.rematchOf && member) {
    const past = await prisma.coinFlip.findFirst({
      where: { id: params.rematchOf, status: "DONE", OR: [{ creatorId: user.id }, { opponentId: user.id }] },
      select: { creatorId: true, creator: { select: { username: true } }, opponent: { select: { username: true } } },
    });
    if (past) reserveFor = (past.creatorId === user.id ? past.opponent?.username : past.creator.username) ?? null;
  }

  // Mes tables échues pas encore balayées : la carte revient (« Personne n'a relevé ta table »). Au plus une fois
  // par minute : l'affichage, lui, ignore déjà les tables échues.
  if (member && (await rateLimit(`coinflip-sweep:${user.id}`, { limit: 1, windowSeconds: 60 }, { store: "memory" })).success) {
    await sweepCasinoWith(prisma, { now: new Date(view.serverNow) }, { creatorId: user.id }, pushLater).catch((e) => console.error("[casino] balayage du salon", e));
  }

  // Pourquoi le joueur ne peut pas poser de carte (null : il peut), dit à la place du bouton : invité, compte banni
  // ou en suppression, jeu coupé, puis les refus déjà connus (compte trop récent, verrou du parrainage, tables ou
  // lancers du jour au maximum). Le serveur revérifie tout sous verrou à la pose.
  const stakeBlock = async (): Promise<CasinoActionError | null> => {
    if (user.isGuest) return "GUEST";
    if (!member) return user.bannedAt ? "BANNED" : "UNAVAILABLE";
    if (!rules.coinflip.enabled) return "DISABLED";
    return playBlockFor(user, { counterpartyId: null, creating: true }, new Date(view.serverNow));
  };

  const [lobby, mine, history, replays, state, pulse, block] = await Promise.all([
    tab === "tables" ? listLobby({ viewerId: user.id, tier: tierOrder, cursor: null, locale }) : null,
    tab === "mes-tables" ? listMyTables(user.id, locale) : null,
    tab === "historique" ? listHistory(user.id, locale) : null,
    member ? pendingReplays(user.id, locale) : [],
    member ? myTablesState(user.id) : null,
    casinoPulse(),
    stakeBlock(),
  ]);

  return (
    <PageShell>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        {view.access.preview && <PreviewBanner phase={view.access.phase} />}
        <CoinFlipSalon
          tab={tab}
          tiers={tiers}
          tier={params.tier}
          lobby={lobby}
          mine={mine}
          history={history}
          stakeBlock={block}
          allowed={allowed}
          expiryHours={rules.coinflip.expiryHours}
          pollSeconds={rules.coinflip.lobbyPollSeconds}
          reserveFor={member ? reserveFor : null}
          replays={replays}
          counts={state ? { mine: state.mine.length, invitations: state.invitations.length } : null}
          maxOpenTables={rules.coinflip.maxOpenTables}
          signature={state ? mineSignature(state) : null}
          pulse={pulse}
          serverNow={view.serverNow}
        />
      </div>
    </PageShell>
  );
}
