import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import dynamic from "next/dynamic";
import { InstallPrestigeCosmetics } from "@/components/admin/InstallPrestigeCosmetics";
import { PrestigeSettingsForm } from "@/components/admin/PrestigeSettingsForm";
import { SettingLogList } from "@/components/admin/SettingLogList";
import type { RarityInfo } from "@/components/prestige/RebirthFlow";
import { Link } from "@/i18n/navigation";
import { localize, NOT_REWARDABLE_KINDS, parseLocalized } from "@/lib/boosters/types";
import { rarityColor } from "@/lib/catalog/appearance";
import { sealOf } from "@/lib/prestige/printing";
import { PRESTIGE_SETTING_KEYS, type PrestigeSettings } from "@/lib/settings/prestige-form";
import { recentSettingLogs, requireAdmin } from "@/server/admin";
import { getCatalogStats } from "@/server/catalog/queries";
import { getRarityDefinitions } from "@/server/catalog/rarities";
import { prisma } from "@/server/db";
import { printingOverview, prestigeBalance, recentRebirths, ritePreviewSample } from "@/server/prestige/admin-queries";
import { getSetting } from "@/server/settings";
import { getCurrentUser } from "@/server/user";

// Banc des rites : les deux rites (sons, Web Animations, images) ne se chargent que sur cette page, au premier essai
const RitePreviewBench = dynamic(() => import("@/components/admin/RitePreviewBench").then((m) => m.RitePreviewBench));

/** Prestige : interrupteur et réglages, banc des rites, aperçu d'équilibrage (seuils, joueurs éligibles), dernières renaissances. */
export default async function AdminPrestigePage() {
  await requireAdmin();
  const locale = await getLocale();
  const [t, format, tRarity, values, logs, definitions, catalog, rebirths, printings, sample, me, boosterTypes] = await Promise.all([
    getTranslations("admin.prestige"),
    getFormatter(),
    getTranslations("rarity"),
    Promise.all(PRESTIGE_SETTING_KEYS.map((k) => getSetting(k))),
    recentSettingLogs(["prestige."]),
    getRarityDefinitions(),
    getCatalogStats(),
    recentRebirths(),
    printingOverview(),
    ritePreviewSample(locale),
    getCurrentUser(),
    // Booster offert à la renaissance : des boosters à ouvrir, jamais un sachet scellé ni un booster garanti
    prisma.boosterType.findMany({ where: { kind: { notIn: [...NOT_REWARDABLE_KINDS] } }, orderBy: [{ family: "asc" }, { sortOrder: "asc" }, { id: "asc" }], select: { slug: true, name: true } }),
  ]);
  const settings = Object.fromEntries(PRESTIGE_SETTING_KEYS.map((k, i) => [k, values[i]])) as PrestigeSettings;
  const nameOf = (key: string) => (tRarity.has(key as "COMMON") ? tRarity(key as "COMMON") : key);
  const rarities: RarityInfo[] = definitions.map((d) => ({ key: d.key, seal: d.seal, name: nameOf(d.key), color: rarityColor(d.key, d.appearance) }));
  const balance = await prestigeBalance({
    order: definitions.map((d) => d.key),
    published: catalog.byRarity,
    required: settings["prestige.requiredCount"],
  });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-2xl">{t("title")}</h1>
        <p className="max-w-prose text-sm text-text-muted">{t("intro")}</p>
        <p className="text-sm">
          {settings["prestige.enabled"] ? t("statusOn") : t("statusOff")}{" "}
          <Link href="/prestige" className="text-link underline underline-offset-4">
            {t("openPage")}
          </Link>
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="font-title text-lg font-bold">{t("balance.title")}</h2>
        <p className="text-sm text-text-muted">{t("balance.summary", { eligible: balance.eligible, near: balance.near })}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <thead className="text-left text-text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">{t("balance.rarity")}</th>
                <th className="py-1 pr-3 font-normal tabular-nums">{t("balance.published")}</th>
                <th className="py-1 pr-3 font-normal tabular-nums">{t("balance.required")}</th>
                <th className="py-1 font-normal tabular-nums">{t("balance.players")}</th>
              </tr>
            </thead>
            <tbody>
              {balance.rows.map((r) => (
                <tr key={r.rarity} className="border-t border-border">
                  <td className="py-1.5 pr-3">{nameOf(r.rarity)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{format.number(r.published)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{r.capped ? t("balance.requiredCapped", { count: r.required }) : t("balance.requiredValue", { count: r.required, pct: Math.round((r.required / r.published) * 100) })}</td>
                  <td className="py-1.5 tabular-nums">{format.number(r.players)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {balance.unset.length > 0 && <p className="text-sm text-shu">{t("balance.unset", { rarities: balance.unset.map(nameOf).join(", ") })}</p>}
        {balance.closest.length > 0 && (
          <p className="text-sm text-text-muted">
            {t("balance.closest")} {balance.closest.map((c) => `${c.username} (${format.number(Math.min(1, c.progress), { style: "percent" })})`).join(" · ")}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-title text-lg font-bold">{t("printings.title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("printings.hint")}</p>
        {printings.length === 0 ? (
          <p className="text-sm text-text-muted">{t("printings.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {printings.map((p) => {
              const seal = sealOf(p.printing, settings["prestige.printing.seals"]);
              return (
                <li key={p.printing} className="flex flex-wrap items-baseline gap-x-3 border-t border-border py-1.5">
                  {seal && (
                    <span lang="ja" className="font-seal text-shu">
                      {seal}
                    </span>
                  )}
                  <b>{t("printings.name", { printing: p.printing })}</b>
                  {p.printing === settings["prestige.printing.current"] && <span className="text-xs font-bold text-kin">{t("printings.current")}</span>}
                  <span className="text-text-muted">{t("printings.row", { cards: p.cards, issued: p.issued, capacity: p.capacity, alive: p.alive })}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-title text-lg font-bold">{t("ritePreview.title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("ritePreview.intro")}</p>
        <RitePreviewBench
          rarities={rarities}
          cards={sample.cards}
          booster={sample.booster}
          boosters={sample.boosters}
          current={settings["prestige.riteStyle"]}
          player={{
            username: me?.username ?? "Kiraku",
            image: me?.image ?? null,
            frame: me?.decor.frame ?? null,
            prestige: me?.prestige ?? 0,
            agreement: me?.titleAgreement ?? "MASC",
          }}
        />
      </section>

      <PrestigeSettingsForm initial={settings} published={catalog.byRarity} boosterTypes={boosterTypes.map((b) => ({ slug: b.slug, name: localize(parseLocalized(b.name), locale) }))} />

      <section className="flex flex-col gap-3">
        <h2 className="font-title text-lg font-bold">{t("cosmetics.title")}</h2>
        <p className="max-w-prose text-sm text-text-muted">{t("cosmetics.intro")}</p>
        <InstallPrestigeCosmetics />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-title text-lg font-bold">{t("rebirths.title")}</h2>
        {rebirths.length === 0 ? (
          <p className="text-sm text-text-muted">{t("rebirths.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {rebirths.map((r) => (
              <li key={r.id} className="border-t border-border">
                {/* Cartes améliorées par le passage : repliées, une flèche les déplie */}
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 py-1.5 [&::-webkit-details-marker]:hidden">
                    <span className="flex min-w-0 flex-1 flex-wrap gap-x-3">
                      <b>#{r.globalRank}</b>
                      <span>{r.user.username}</span>
                      <span className="text-text-muted">{t("rebirths.row", { number: r.number, cards: r.uniqueCards, zeni: r.zeni })}</span>
                      <span className="text-text-muted">{format.dateTime(r.createdAt, { dateStyle: "medium", timeStyle: "short" })}</span>
                    </span>
                    <span className="shrink-0 text-xs text-kin">{t("rebirths.upgrades", { count: r.heirs.length })}</span>
                    <span aria-hidden="true" className="shrink-0 text-text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none">⌄</span>
                  </summary>
                  {r.heirs.length === 0 ? (
                    <p className="pb-2 pl-4 text-text-muted">{t("rebirths.noUpgrade")}</p>
                  ) : (
                    <ul className="flex flex-col gap-1 pb-2 pl-4">
                      {r.heirs.map((h) => {
                        const rarity = rarities.find((x) => x.key === h.rarity);
                        const seal = h.printing !== null ? sealOf(h.printing, settings["prestige.printing.seals"]) : null;
                        return (
                          <li key={h.userCardId} className="flex flex-wrap items-baseline gap-x-3">
                            <span aria-hidden="true" lang="ja" className="font-seal" style={{ color: rarity?.color }}>
                              {rarity?.seal}
                            </span>
                            <span className="font-bold">{h.name}</span>
                            <span className="text-text-muted">{rarity?.name ?? h.rarity}</span>
                            <span className="text-kin">{t(h.heritage === 1 ? "rebirths.becamePrestige" : "rebirths.levelUp", { level: h.heritage })}</span>
                            {h.printing !== null && <span className="text-shu">{t("rebirths.engraved", { seal: seal ?? h.printing, serial: h.serial ?? 0 })}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SettingLogList logs={logs} />
    </div>
  );
}
