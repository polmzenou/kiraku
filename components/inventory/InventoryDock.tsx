"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import type { SealedKind } from "@/lib/boosters/draw";
import type { SealedDisplay, SealedDropView } from "@/lib/boosters/view";
import { claimAmbassadorPackAction, type AmbassadorPackResult } from "@/server/actions/ambassador";
import type { IncenseState } from "@/server/boosters/incense";
import { BoosterArt } from "../boosters/BoosterArt";
import type { CreditedBooster } from "../boosters/CreditStrip";
import { IncensePanel, SuperIncensePanel } from "../boosters/IncensePanel";
import { useChatState } from "../chat/chat-store";
import { ButtonLink } from "../ui/ButtonLink";
import { CloseIcon, IconButton } from "../ui/IconButton";

export type InventoryAmbassador = { status: "available" | "claimed"; count: number; boosterName: string; nextAt: Date };

/** Booster prestige / gravé donné par l'équipe : un par ligne, sa dernière carte est promise. */
export type SpecialBoosterItem = Pick<CreditedBooster, "slug" | "name" | "shape" | "theme" | "emblem" | "contents"> & {
  id: string;
  heritage: number;
  printing: number | null;
  serial: number | null;
};

export type InventoryProps = {
  credits: CreditedBooster[];
  specials?: SpecialBoosterItem[];
  sealed: { drops: SealedDropView[]; displays: Partial<Record<SealedKind, SealedDisplay>>; karma: { current: number; threshold: number } };
  incense: IncenseState | null;
  ambassador: InventoryAmbassador | null;
};

/** Sac au trait, comme les autres icônes de l'interface. */
function BagIcon({ size = 24 }: { size?: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 8h12l-1 12a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      <path d="M9.5 13h5" />
    </svg>
  );
}

/** Sachets scellés regroupés par sorte : « Ouvrir » prend le plus ancien, « Offrir » le premier encore offrable. */
function groupSealed(drops: SealedDropView[]) {
  const groups = new Map<SealedKind, { kind: SealedKind; ids: string[]; giftable: string | null; giver: string | null }>();
  for (const d of drops) {
    const g = groups.get(d.kind) ?? { kind: d.kind, ids: [], giftable: null, giver: null };
    g.ids.push(d.id);
    if (d.giftable && !g.giftable) g.giftable = d.id;
    if (d.giver && !g.giver) g.giver = d.giver;
    groups.set(d.kind, g);
  }
  return [...groups.values()];
}

/**
 * Inventaire de l'accueil : une bulle (à gauche de celle du chat sur ordinateur, au-dessus de la barre de navigation sur
 * mobile) qui ouvre le pack Ambassadeur, les boosters à ouvrir (crédités et sachets scellés Divin et Apocalyptique) et
 * l'Encens. La pastille compte ce qui attend une action. Le serveur décide de tout : liens d'ouverture et actions.
 */
export function InventoryDock({ credits, specials = [], sealed, incense, ambassador }: InventoryProps) {
  const t = useTranslations("inventory");
  const chat = useChatState();
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const sealedGroups = groupSealed(sealed.drops.filter((d) => sealed.displays[d.kind]));
  const boosterCount = credits.reduce((s, c) => s + c.count, 0) + sealedGroups.reduce((s, g) => s + g.ids.length, 0) + specials.length;
  const incenseReady = incense && incense.available > 0 && (incense.activeUntil === null || incense.activeUntil <= incense.serverNow) ? incense.available : 0;
  // Super Encens : visible seulement à partir du prestige requis (incense.super === null en dessous)
  const superIncense = incense?.super ?? null;
  const superReady =
    incense && superIncense && superIncense.available > 0 && (superIncense.activeUntil === null || superIncense.activeUntil <= incense.serverNow)
      ? superIncense.available
      : 0;
  const pending = boosterCount + (ambassador?.status === "available" ? 1 : 0) + incenseReady + superReady;

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  // La bulle s'efface pendant que le chat est ouvert (son panneau prend le coin)
  const hidden = chat.open || chat.closing;

  return (
    <>
      {!hidden && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={pending > 0 ? t("openWithCount", { count: pending }) : t("open")}
          aria-haspopup="dialog"
          className={`fixed right-4 bottom-[calc(var(--mobile-nav-height)+0.75rem)] z-40 flex size-14 items-center justify-center rounded-full border border-kin/70 bg-[radial-gradient(70%_70%_at_35%_25%,color-mix(in_srgb,var(--color-kin)_35%,transparent),transparent),var(--color-surface)] text-kin shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-kin)_12%,transparent),var(--shadow-float)] transition-transform active:scale-95 motion-reduce:transition-none lg:bottom-6 ${
            chat.available ? "lg:right-22" : "lg:right-6"
          }`}
        >
          <BagIcon />
          {pending > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 flex h-5.5 min-w-5.5 items-center justify-center rounded-full bg-kin px-1.5 text-xs font-bold text-sumi tabular-nums ring-2 ring-bg"
            >
              {pending > 99 ? "99+" : pending}
            </span>
          )}
        </button>
      )}

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[90dvh] w-full max-w-none translate-y-full overflow-hidden rounded-t-3xl border-t border-border bg-bg p-0 text-text opacity-0 shadow-float transition-[translate,opacity,display,overlay] transition-discrete duration-300 ease-out backdrop:bg-black/60 open:flex open:translate-y-0 open:flex-col open:opacity-100 starting:open:translate-y-full starting:open:opacity-0 motion-reduce:transition-none md:inset-0 md:m-auto md:max-h-[85dvh] md:w-[min(56rem,calc(100vw-4rem))] md:translate-y-4 md:rounded-hero md:border md:open:translate-y-0 md:starting:open:translate-y-4"
      >
        {/* Liseré or et vermillon, puis l'en-tête au sceau 蔵 */}
        <div aria-hidden="true" className="h-0.75 shrink-0 bg-[linear-gradient(90deg,transparent,var(--color-kin)_30%,var(--color-shu)_70%,transparent)]" />
        <span aria-hidden="true" className="mt-2 h-1.5 w-10 shrink-0 self-center rounded-full bg-text-muted/30 md:hidden" />
        <header className="flex shrink-0 items-center gap-3 border-b border-border bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-kin)_10%,transparent),transparent_55%)] px-4 pt-2 pb-3 md:gap-4 md:px-7 md:pt-5 md:pb-4">
          <span
            aria-hidden="true"
            lang="ja"
            className="flex size-11 shrink-0 items-center justify-center rounded-control border border-kin/50 bg-kin/10 font-seal text-2xl text-kin md:size-13 md:text-3xl"
          >
            蔵
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="text-[10px] font-bold tracking-[0.2em] text-shu uppercase md:text-[11px]">
              {t("kicker")}
              <span aria-hidden="true"> · </span>
              <span lang="ja" className="font-seal tracking-normal">
                持ち物
              </span>
            </p>
            <h2 id={titleId} className="truncate font-heading text-xl font-extrabold md:text-2xl">
              {t("title")}
            </h2>
          </div>
          <div className="hidden gap-2 sm:flex">
            {boosterCount > 0 && <Chip>{t("boosterChip", { count: boosterCount })}</Chip>}
            {incense && incense.available > 0 && (
              <Chip>
                <span aria-hidden="true" lang="ja" className="font-seal text-kin">
                  香
                </span>
                {t("incenseChip", { count: incense.available })}
              </Chip>
            )}
            {superIncense && superIncense.available > 0 && (
              <Chip>
                <span aria-hidden="true" lang="ja" className="font-seal text-ai">
                  極
                </span>
                <span className="sr-only">{t("superIncenseLabel")}</span>
                {t("incenseChip", { count: superIncense.available })}
              </Chip>
            )}
          </div>
          <IconButton aria-label={t("close")} onClick={() => dialog.current?.close()} tone="lacquer">
            <CloseIcon />
          </IconButton>
        </header>

        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto *:shrink-0 overscroll-contain px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:gap-6 md:px-7 md:pt-6 md:pb-7">
          {ambassador && <AmbassadorTile {...ambassador} />}

          <section aria-labelledby={`${titleId}-boosters`} className="flex flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <span aria-hidden="true" lang="ja" className="font-seal text-lg text-shu">
                封
              </span>
              <h3 id={`${titleId}-boosters`} className="font-title text-lg font-extrabold">
                {t("boostersTitle")}
              </h3>
              {boosterCount > 0 && <span className="text-xs text-text-muted tabular-nums">{t("boostersTotal", { count: boosterCount })}</span>}
            </div>
            {boosterCount === 0 ? (
              <p className="rounded-card border border-dashed border-border p-4 text-sm text-text-muted">{t("empty")}</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6 md:gap-3">
                {specials.map((b) => (
                  <SpecialTile key={b.id} booster={b} />
                ))}
                {sealedGroups.map((g) => (
                  <SealedTile key={g.kind} group={g} display={sealed.displays[g.kind]!} karma={sealed.karma} />
                ))}
                {credits.map((c) => (
                  <CreditTile key={c.slug} credit={c} />
                ))}
              </ul>
            )}
            <a
              href="#boosters"
              onClick={() => dialog.current?.close()}
              className="inline-flex min-h-11 items-center gap-2 self-start rounded-control text-sm font-bold text-link hover:underline"
            >
              <span aria-hidden="true" lang="ja" className="font-seal text-kin">
                開
              </span>
              {t("seeAll")}
            </a>
          </section>

          {incense && <IncensePanel state={incense} />}
          {incense && superIncense && <SuperIncensePanel state={superIncense} incense={incense} />}
        </div>
      </dialog>
    </>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-8 items-center gap-1.5 rounded-pill border border-border bg-surface px-3 text-xs font-bold tabular-nums">{children}</span>;
}

function TileShell({ tone, children }: { tone: "plain" | "kin" | "divin" | "apocalypse"; children: React.ReactNode }) {
  const tones = {
    plain: "border-border bg-surface",
    kin: "border-kin/45 bg-surface",
    divin:
      "border-[color-mix(in_srgb,var(--color-rarity-label-mythic,#d4a9c8)_55%,transparent)] bg-[radial-gradient(90%_70%_at_50%_30%,rgb(212_169_200/0.18),transparent),var(--color-surface)] shadow-[0_0_28px_-8px_rgb(212_169_200/0.6)]",
    apocalypse: "border-shu/50 bg-[radial-gradient(90%_70%_at_50%_30%,color-mix(in_srgb,var(--color-shu)_16%,transparent),transparent),var(--color-surface)]",
  } as const;
  return <li className={`relative flex min-w-0 flex-col gap-2 rounded-card border p-2 md:p-2.5 ${tones[tone]}`}>{children}</li>;
}

function CountBadge({ count }: { count: number }) {
  const t = useTranslations("boosters");
  if (count < 2) return null;
  return (
    <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 z-10 flex h-7 min-w-7 items-center justify-center rounded-full bg-kin px-1.5 text-xs font-bold text-sumi tabular-nums ring-3 ring-surface">
      {t("creditCount", { count })}
    </span>
  );
}

function CreditTile({ credit }: { credit: CreditedBooster }) {
  const t = useTranslations("boosters");
  return (
    <TileShell tone={credit.guarantee ? "kin" : "plain"}>
      <div className="relative px-1.5 pt-1">
        <BoosterArt shape={credit.shape} theme={credit.theme} emblem={credit.emblem} name={credit.name} contents={credit.contents} guarantee={credit.guarantee} compact flatShadow />
        <CountBadge count={credit.count} />
      </div>
      <p className="line-clamp-2 text-center text-xs leading-tight font-bold">{credit.name}</p>
      <ButtonLink href={`/ouvrir/${credit.slug}?credit=1`} variant="primary" size="sm" className="mt-auto w-full px-2 text-xs">
        <span aria-hidden="true">{t("openCredit")}</span>
        <span className="sr-only">{t("openCreditLabel", { count: credit.count, name: credit.name })}</span>
      </ButtonLink>
    </TileShell>
  );
}

function SpecialTile({ booster }: { booster: SpecialBoosterItem }) {
  const t = useTranslations("inventory");
  const promise = t("specialPromise", {
    heritage: booster.heritage,
    printing: booster.printing ?? 0,
    serial: booster.serial ?? 0,
    engraved: booster.printing === null ? "none" : booster.serial === null ? "random" : "chosen",
  });
  return (
    <TileShell tone="kin">
      <div className="relative px-1.5 pt-1">
        <BoosterArt shape={booster.shape} theme={booster.theme} emblem={booster.emblem} name={booster.name} contents={booster.contents} guarantee compact flatShadow />
        <span className="absolute -top-1.5 -left-1.5 z-10 rounded-pill border border-kin/60 bg-bg px-2 py-0.5 text-[10px] font-bold text-kin">
          {t(booster.printing === null ? "specialHeritage" : booster.heritage > 0 ? "specialBoth" : "specialEngraved")}
        </span>
      </div>
      <p className="line-clamp-2 text-center text-xs leading-tight font-bold">{booster.name}</p>
      <p className="text-center text-[10px] leading-tight text-kin tabular-nums">{promise}</p>
      <ButtonLink href={`/ouvrir/${booster.slug}?special=${booster.id}`} variant="primary" size="sm" className="mt-auto w-full px-2 text-xs">
        <span aria-hidden="true">{t("specialOpen")}</span>
        <span className="sr-only">{t("specialOpenLabel", { name: booster.name, promise })}</span>
      </ButtonLink>
    </TileShell>
  );
}

function SealedTile({
  group,
  display,
  karma,
}: {
  group: { kind: SealedKind; ids: string[]; giftable: string | null; giver: string | null };
  display: SealedDisplay;
  karma: { current: number; threshold: number };
}) {
  const t = useTranslations("sealed");
  const tInv = useTranslations("inventory");
  const apocalypse = group.kind === "apocalypse";
  const blessed = apocalypse && karma.threshold > 0 && karma.current >= karma.threshold;
  return (
    <TileShell tone={apocalypse ? "apocalypse" : "divin"}>
      <div className="relative px-1.5 pt-1">
        <BoosterArt shape={display.shape} theme={display.theme} emblem={display.emblem} name={display.name} contents={display.contents} compact flatShadow />
        <span className="absolute -top-1.5 -left-1.5 z-10 rounded-pill border border-border bg-bg px-2 py-0.5 text-[10px] font-bold text-text-muted">{tInv("sealed")}</span>
        <CountBadge count={group.ids.length} />
      </div>
      <p className="line-clamp-2 text-center text-xs leading-tight font-bold">{display.name}</p>
      {apocalypse && karma.threshold > 0 && (
        <div className="flex flex-col gap-1">
          <div className="h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            <div className="h-full origin-left rounded-full bg-shu" style={{ transform: `scaleX(${Math.min(1, karma.current / karma.threshold)})` }} />
          </div>
          <p className={`text-center text-[10px] leading-tight tabular-nums ${blessed ? "font-bold text-kin" : "text-text-muted"}`}>
            {blessed ? t("karmaBlessed") : t("karma", { current: karma.current, threshold: karma.threshold })}
          </p>
        </div>
      )}
      {group.giver && <p className="truncate text-center text-[10px] text-text-muted">{t("giftedBy", { name: group.giver })}</p>}
      <div className="mt-auto flex gap-1.5">
        <ButtonLink href={`/ouvrir/${display.slug}?sachet=${group.ids[0]}`} variant="primary" size="sm" className="min-w-0 flex-1 px-2 text-xs">
          {t("open")}
        </ButtonLink>
        {group.giftable && (
          <ButtonLink href={`/amis?sachet=${group.giftable}`} size="sm" className="shrink-0 px-2.5 text-xs" aria-label={tInv("giftLabel", { name: display.name })}>
            <span aria-hidden="true" lang="ja" className="font-seal text-shu">
              贈
            </span>
          </ButtonLink>
        )}
      </div>
    </TileShell>
  );
}

function AmbassadorTile({ status, count, boosterName, nextAt }: InventoryAmbassador) {
  const t = useTranslations("ambassador.pack");
  const tInv = useTranslations("inventory");
  const format = useFormatter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const claim = () =>
    startTransition(async () => {
      setError(null);
      let res: AmbassadorPackResult;
      try {
        res = await claimAmbassadorPackAction({});
      } catch {
        setError(t("errors.UNAVAILABLE"));
        return;
      }
      // Réussite : l'action rafraîchit la page, les boosters arrivent dans « Sachets à ouvrir »
      if (!res.ok) setError(t(`errors.${res.error}`));
    });

  const ready = status === "available";
  return (
    <section
      aria-labelledby="inventory-ambassador"
      className={`relative flex flex-wrap items-center gap-3 overflow-hidden rounded-card border p-3 md:gap-4 md:p-4 ${
        ready ? "border-hisui/60 bg-[linear-gradient(100deg,color-mix(in_srgb,var(--color-hisui)_16%,transparent),transparent_60%),var(--color-surface)]" : "border-border bg-surface"
      }`}
    >
      <span aria-hidden="true" lang="ja" className="pointer-events-none absolute -top-6 right-24 font-seal text-[7rem] leading-none text-hisui/[0.07] max-sm:hidden">
        使
      </span>
      <span
        aria-hidden="true"
        lang="ja"
        className="flex size-11 shrink-0 items-center justify-center rounded-control border border-hisui/50 bg-hisui/15 font-seal text-2xl text-hisui md:size-12"
      >
        使
      </span>
      <div className="relative flex min-w-0 flex-1 flex-col gap-0.5">
        {ready && <p className="text-[11px] font-bold tracking-[0.16em] text-hisui uppercase">{tInv("toClaim")}</p>}
        <h3 id="inventory-ambassador" className="font-title font-extrabold md:text-lg">
          {t("title")}
        </h3>
        <p className="text-xs text-text-muted md:text-sm">
          {ready
            ? t("available", { count, name: boosterName })
            : t("claimed", { when: format.dateTime(nextAt, { weekday: "long", hour: "2-digit", minute: "2-digit" }) })}
        </p>
        {error && (
          <p role="alert" className="text-sm text-shu">
            {error}
          </p>
        )}
      </div>
      {ready && (
        <button
          type="button"
          onClick={claim}
          disabled={pending}
          className="relative inline-flex min-h-11 items-center justify-center rounded-pill bg-linear-to-b from-hisui to-[color-mix(in_srgb,var(--color-hisui)_75%,black)] px-5 text-sm font-bold whitespace-nowrap text-sumi shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_8px_20px_color-mix(in_srgb,var(--color-hisui)_25%,transparent)] transition-transform active:scale-[.97] disabled:opacity-50 motion-reduce:transition-none max-sm:w-full"
        >
          {pending ? t("claiming") : t("claim")}
        </button>
      )}
    </section>
  );
}
