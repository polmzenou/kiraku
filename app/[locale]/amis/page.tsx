import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { GuestBootstrap } from "@/components/GuestBootstrap";
import { PageShell } from "@/components/PageShell";
import { SectionTitle } from "@/components/SectionTitle";
import { AddFriendForm } from "@/components/social/AddFriendForm";
import { FriendCard, type FriendCardView } from "@/components/social/FriendCard";
import { PlayerRow } from "@/components/social/PlayerRow";
import { RowActions } from "@/components/social/RowActions";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Link } from "@/i18n/navigation";
import { SEARCH_MAX_LENGTH } from "@/lib/catalog/search";
import { TradeList, TradeReveals } from "@/components/social/TradeList";
import { offlineFor } from "@/lib/social/presence";
import { countIncomingRequests, listBlocked, listFriends, listRequests } from "@/server/social/queries";
import { expireTradesFor } from "@/server/social/trade-core";
import { countIncomingTrades, listTrades } from "@/server/social/trades";
import { prisma } from "@/server/db";
import { getSetting } from "@/server/settings";
import { getCurrentUser } from "@/server/user";
import { inputClass } from "@/components/ui/Field";
import { GiftSealedButton } from "@/components/social/GiftSealedButton";
import type { GiftLimits } from "@/components/social/GiftSheet";
import type { SealedKind } from "@/lib/boosters/draw";
import { findOwnSealed } from "@/server/boosters/open";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const TABS = ["amis", "demandes", "echanges", "bloques", "ajouter"] as const;
type Tab = (typeof TABS)[number];

function one(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

/** Amis (grille de cartes), demandes reçues et envoyées, échanges, joueurs bloqués et ajout. Réservé aux comptes inscrits. */
export default async function FriendsPage({ searchParams }: PageProps<"/[locale]/amis">) {
  const [t, format, user, sp] = await Promise.all([getTranslations("friends"), getFormatter(), getCurrentUser(), searchParams]);

  if (!user) {
    return (
      <PageShell>
        <GuestBootstrap />
      </PageShell>
    );
  }

  const title = <SectionTitle level={1} kanji="友" title={t("title")} subtitle={t("subtitle")} />;

  if (user.isGuest || !(await getSetting("social.enabled"))) {
    return (
      <PageShell>
        {title}
        <div className="flex flex-col items-start gap-3 lacquer rounded-card p-4">
          <p>{user.isGuest ? t("guestOnly") : t("disabled")}</p>
          {user.isGuest && (
            <ButtonLink href="/inscription" variant="primary">
              {t("signUp")}
            </ButtonLink>
          )}
        </div>
      </PageShell>
    );
  }

  const rawTab = one(sp.onglet);
  const tab: Tab = TABS.includes(rawTab as Tab) ? (rawTab as Tab) : "amis";
  const q = (one(sp.q) ?? "").trim().slice(0, SEARCH_MAX_LENGTH);
  const page = Math.min(Math.max(Number.parseInt(one(sp.page) ?? "0", 10) || 0, 0), 1000);
  const [incomingCount, incomingTrades, tradesEnabled, friendCount] = await Promise.all([
    countIncomingRequests(user.id),
    countIncomingTrades(user.id),
    getSetting("trades.enabled"),
    prisma.friendship.count({ where: { status: "ACCEPTED", OR: [{ requesterId: user.id }, { addresseeId: user.id }] } }),
  ]);

  // Onglets soulignés : le compte d'amis en gris, les demandes et échanges reçus en pastille vermillon
  const tabLink = (key: Tab, label: string, badge?: number, count?: number) => (
    <li key={key} className="shrink-0">
      <Link
        href={key === "amis" ? "/amis" : `/amis?onglet=${key}`}
        aria-current={tab === key ? "page" : undefined}
        className="-mb-px inline-flex min-h-12 items-center gap-1.5 border-b-2 border-transparent px-3 text-sm font-bold text-text-muted transition-colors hover:text-text aria-[current=page]:border-shu aria-[current=page]:text-text"
      >
        {label}
        {count ? <span className="text-xs text-text-muted tabular-nums">{format.number(count)}</span> : null}
        {badge ? <span className="rounded-full bg-shu-btn px-1.5 text-xs font-bold text-washi-paper tabular-nums">{badge}</span> : null}
      </Link>
    </li>
  );

  return (
    <PageShell>
      <header className="flex flex-col gap-3 border-b border-border md:flex-row md:items-end md:justify-between md:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-bold tracking-[0.2em] text-shu uppercase">
            {t("kicker")}
            <span aria-hidden="true"> · </span>
            <span lang="ja" className="font-seal tracking-normal">
              友達
            </span>
          </p>
          <h1 className="flex items-baseline gap-3 font-heading text-4xl leading-tight font-extrabold md:text-5xl">
            {t("heading")}
            <span className="font-body text-lg font-normal text-text-muted tabular-nums">{format.number(friendCount)}</span>
          </h1>
        </div>
        <nav aria-label={t("tabsLabel")} className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0" data-swipe-ignore>
          <ul className="flex gap-1">
            {tabLink("amis", t("tabs.friends"), undefined, friendCount)}
            {tabLink("demandes", t("tabs.requests"), incomingCount)}
            {tradesEnabled && tabLink("echanges", t("tabs.trades"), incomingTrades)}
            {tabLink("bloques", t("tabs.blocked"))}
            {tabLink("ajouter", t("tabs.add"))}
          </ul>
        </nav>
      </header>

      {tab === "amis" && <FriendsTab userId={user.id} q={q} page={page} sachet={await giftableSealed(user.id, one(sp.sachet))} />}
      {tab === "demandes" && <RequestsTab userId={user.id} format={format} />}
      {tab === "echanges" && <TradesTab userId={user.id} />}
      {tab === "bloques" && <BlockedTab userId={user.id} />}
      {tab === "ajouter" && (
        <section className="flex max-w-xl flex-col gap-3 lacquer rounded-card p-4">
          <SectionTitle kanji="友" title={t("addTitle")} />
          <AddFriendForm />
        </section>
      )}
    </PageShell>
  );
}

/** Sachet scellé à offrir (?sachet=…) : seulement s'il est au joueur, non ouvert et encore offrable. */
async function giftableSealed(userId: string, raw: string | undefined) {
  if (!raw || !/^[A-Za-z0-9_-]{1,40}$/.test(raw)) return null;
  const found = await findOwnSealed(userId, raw);
  return found?.giftable ? found : null;
}

/** Limites citées par les messages de refus d'un cadeau. */
async function giftLimits(): Promise<GiftLimits> {
  const [perDaySent, perDayReceived, minAccountAgeHours, minFriendshipHours, sealedMinAccountDays, sealedPerWindow, sealedWindowDays] = await Promise.all([
    getSetting("gifts.perDaySent"),
    getSetting("gifts.perDayReceived"),
    getSetting("gifts.minAccountAgeHours"),
    getSetting("gifts.minFriendshipHours"),
    getSetting("gifts.sealedMinAccountDays"),
    getSetting("gifts.sealedPerWindow"),
    getSetting("gifts.sealedWindowDays"),
  ]);
  return { perDaySent, perDayReceived, minAccountAgeHours, minFriendshipHours, sealedMinAccountDays, sealedPerWindow, sealedWindowDays };
}

async function FriendsTab({ userId, q, page, sachet }: { userId: string; q: string; page: number; sachet: { id: string; kind: SealedKind } | null }) {
  const t = await getTranslations("friends");
  const [onlineSeconds, max] = await Promise.all([getSetting("presence.onlineSeconds"), getSetting("friends.max")]);
  const [{ items, hasMore, total, online }, limits] = await Promise.all([listFriends(userId, q, page, onlineSeconds), sachet ? giftLimits() : null]);
  const now = new Date();
  const status = (f: (typeof items)[number]): string | null => {
    if (f.online) return t("online");
    if (!f.lastSeenAt) return null;
    const away = offlineFor(f.lastSeenAt, now);
    return t(`seen.${away.unit}`, { count: away.count });
  };
  const view = (f: (typeof items)[number]): FriendCardView => ({
    username: f.username,
    image: f.image,
    isGuest: f.isGuest,
    decor: f.decor,
    online: f.online,
    status: status(f),
  });
  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (p > 0) params.set("page", String(p));
    if (sachet) params.set("sachet", sachet.id);
    const s = params.toString();
    return s ? `/amis?${s}` : "/amis";
  };

  return (
    <>
      {sachet && (
        <p role="status" className="flex items-center gap-3 rounded-card border border-kin bg-surface p-4 text-sm">
          <span aria-hidden="true" lang="ja" className="font-seal text-3xl text-kin">
            {sachet.kind === "divin" ? "天" : "滅"}
          </span>
          {t(sachet.kind === "divin" ? "pickForSealedDivin" : "pickForSealedApocalypse")}
        </p>
      )}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {/* Recherche dans ses propres amis uniquement, filtrée côté serveur (Entrée pour lancer) */}
          <form action="" className="w-full sm:max-w-sm" role="search">
            <label htmlFor="friends-q" className="sr-only">
              {t("searchLabel")}
            </label>
            {sachet && <input type="hidden" name="sachet" value={sachet.id} />}
            <input
              id="friends-q"
              type="search"
              name="q"
              defaultValue={q}
              maxLength={SEARCH_MAX_LENGTH}
              placeholder={t("searchFriend")}
              className={`${inputClass} w-full rounded-pill px-5`}
            />
          </form>
          <p className="flex items-center gap-2 text-xs text-text-muted tabular-nums sm:justify-end">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-2 rounded-full ${online > 0 ? "bg-hisui shadow-[0_0_8px_var(--color-hisui)]" : "bg-text-muted/40"}`} />
              {t("onlineCount", { count: online })}
            </span>
            <span aria-hidden="true">·</span>
            <span>{t("capacity", { count: total, max })}</span>
          </p>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-start gap-3 lacquer rounded-card p-4 text-sm text-text-muted">
            <p>{q ? t("noMatch") : t("empty")}</p>
            {!q && (
              <Link href="/amis?onglet=ajouter" className="font-bold text-link hover:underline">
                {t("addLabel")}
              </Link>
            )}
          </div>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2 md:gap-3 xl:grid-cols-3">
            {items.map((f) => (
              <FriendCard
                key={f.id}
                friend={view(f)}
                extra={sachet && limits ? <GiftSealedButton username={f.username} name={f.username} drop={sachet.id} kind={sachet.kind} limits={limits} /> : undefined}
              />
            ))}
          </ul>
        )}

        {(page > 0 || hasMore) && (
          <nav aria-label={t("pagination")} className="flex justify-between gap-2">
            {page > 0 ? <ButtonLink href={pageHref(page - 1)}>{t("previous")}</ButtonLink> : <span />}
            {hasMore && <ButtonLink href={pageHref(page + 1)}>{t("next")}</ButtonLink>}
          </nav>
        )}
      </section>
    </>
  );
}

async function RequestsTab({ userId, format }: { userId: string; format: Awaited<ReturnType<typeof getFormatter>> }) {
  const t = await getTranslations("friends");
  const { incoming, outgoing } = await listRequests(userId);
  const since = (d: Date) => format.relativeTime(d);

  return (
    <>
      <section className="flex flex-col gap-3">
        <SectionTitle kanji="友" title={t("incoming")} />
        {incoming.length === 0 ? (
          <p className="lacquer rounded-card p-4 text-sm text-text-muted">{t("noIncoming")}</p>
        ) : (
          <ul className="lacquer rounded-card px-3">
            {incoming.map((p) => (
              <PlayerRow key={p.id} player={p} detail={since(p.since)}>
                <RowActions username={p.username} mode="incoming" />
              </PlayerRow>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle kanji="友" title={t("outgoing")} />
        {outgoing.length === 0 ? (
          <p className="lacquer rounded-card p-4 text-sm text-text-muted">{t("noOutgoing")}</p>
        ) : (
          <ul className="lacquer rounded-card px-3">
            {outgoing.map((p) => (
              <PlayerRow key={p.id} player={p} detail={since(p.since)}>
                <RowActions username={p.username} mode="outgoing" />
              </PlayerRow>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

async function BlockedTab({ userId }: { userId: string }) {
  const t = await getTranslations("friends");
  const blocked = await listBlocked(userId);
  return (
    <section className="flex flex-col gap-3">
      <p className="text-sm text-text-muted">{t("blockedIntro")}</p>
      {blocked.length === 0 ? (
        <p className="lacquer rounded-card p-4 text-sm text-text-muted">{t("noBlocked")}</p>
      ) : (
        <ul className="lacquer rounded-card px-3">
          {blocked.map((p) => (
            <PlayerRow key={p.id} player={p}>
              <RowActions username={p.username} mode="blocked" />
            </PlayerRow>
          ))}
        </ul>
      )}
    </section>
  );
}

async function TradesTab({ userId }: { userId: string }) {
  const [t, locale] = await Promise.all([getTranslations("trades"), getLocale()]);
  // Les propositions échues passent en « Expiré » avant l'affichage
  await expireTradesFor(prisma, userId);
  const { received, sent, history, reveals } = await listTrades(userId, locale);
  return (
    <>
      <p className="text-sm text-text-muted">{t("intro")}</p>
      <TradeReveals tradeIds={reveals.tradeIds} cards={reveals.cards} />
      <section className="flex flex-col gap-3">
        <SectionTitle kanji="換" title={t("received")} />
        <TradeList trades={received} mode="received" />
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle kanji="換" title={t("sent")} />
        <TradeList trades={sent} mode="sent" />
      </section>
      <section className="flex flex-col gap-3">
        <SectionTitle kanji="記" title={t("history")} />
        <TradeList trades={history} mode="history" />
      </section>
    </>
  );
}
