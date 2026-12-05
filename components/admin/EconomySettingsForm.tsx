"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { changedSettingKeys } from "@/lib/settings/form";
import { MAX_DAILY_BOOSTER_LINES, MAX_DAILY_TIERS } from "@/lib/economy/daily";
import { MAX_REFERRAL_MILESTONES } from "@/lib/settings/defaults";
import { ECONOMY_SETTING_KEYS, economySettingsSchema, type EconomySettings } from "@/lib/settings/economy-form";
import { updateEconomySettings } from "@/server/actions/admin-settings";
import { Button } from "../ui/Button";
import { FormMessage, NumberField, SelectField, Toggle } from "./fields";
import { useSettingsDraft } from "./SettingsSaveBar";

/** Interrupteurs des missions et de la boutique, paliers de la récompense quotidienne, règles anti-fraude et lots du parrainage. */
export function EconomySettingsForm({
  initial,
  lots,
  boosterTypes,
}: {
  initial: EconomySettings;
  lots: { id: string; name: string }[];
  /** Boosters qu'une récompense peut offrir (ni sachet scellé, ni booster garanti). */
  boosterTypes: { slug: string; name: string }[];
}) {
  const t = useTranslations("admin.economy");
  const tForm = useTranslations("admin.settingsForm");
  const router = useRouter();
  const { draft, base, setDraft, saved } = useSettingsDraft(initial);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const valid = economySettingsSchema.safeParse(draft).success;
  const changed = valid ? changedSettingKeys(ECONOMY_SETTING_KEYS, base, draft) : [];
  const update = <K extends keyof EconomySettings>(key: K, value: EconomySettings[K]) => {
    setDraft({ ...draft, [key]: value });
    setMessage(null);
  };
  const lotOptions = [{ value: "", label: t("noLot") }, ...lots.map((l) => ({ value: l.id, label: l.name }))];

  // Paliers : seuils croissants (vérifiés par le schéma), un lot obligatoire par palier
  type Milestones = EconomySettings["referral.milestones"];
  const milestones = draft["referral.milestones"];
  const milestoneLotOptions = lots.map((l) => ({ value: l.id, label: l.name }));
  const setMilestones = (next: Milestones) => update("referral.milestones", next);
  const setMilestone = (i: number, m: Milestones[number]) => setMilestones(milestones.map((x, j) => (j === i ? m : x)));
  const removeMilestone = (i: number) => setMilestones(milestones.filter((_, j) => j !== i));
  const addMilestone = () =>
    setMilestones([...milestones, { referrals: (milestones.at(-1)?.referrals ?? 0) + 5, lotId: lots[0].id }]);

  // Récompense quotidienne : un palier par jour du cycle, des lignes de boosters par palier ; un booster disparu reste
  // choisi (affiché par son slug)
  type DailyTier = EconomySettings["daily.tiers"][number];
  const dailyTiers = draft["daily.tiers"];
  const dailyBonus = draft["daily.bonus"];
  const setDailyTier = (i: number, tier: DailyTier) => update("daily.tiers", dailyTiers.map((x, j) => (j === i ? tier : x)));
  const setBoosterLine = (i: number, k: number, line: DailyTier["boosters"][number]) =>
    setDailyTier(i, { ...dailyTiers[i], boosters: dailyTiers[i].boosters.map((x, j) => (j === k ? line : x)) });
  // Nouvelle ligne : le premier booster pas encore dans le palier (un type par ligne)
  const addBoosterLine = (i: number) => {
    const used = new Set(dailyTiers[i].boosters.map((b) => b.slug));
    const slug = boosterTypes.find((b) => !used.has(b.slug))?.slug;
    if (slug) setDailyTier(i, { ...dailyTiers[i], boosters: [...dailyTiers[i].boosters, { slug, count: 1 }] });
  };
  const boosterOptions = (current: string) => [
    ...(boosterTypes.some((b) => b.slug === current) ? [] : [{ value: current, label: current }]),
    ...boosterTypes.map((b) => ({ value: b.slug, label: b.name })),
  ];

  const save = () =>
    startTransition(async () => {
      try {
        // Base et brouillon : le serveur n'écrit que les clés modifiées (STALE si l'une a changé en base depuis)
        const sent = { base, draft };
        const res = await updateEconomySettings(sent);
        if (res.ok) {
          setMessage({ tone: "ok", text: t("saved", { count: res.changed.length }) });
          saved(sent);
          router.refresh();
        } else {
          setMessage({ tone: "error", text: res.error === "STALE" ? tForm("errors.STALE") : t(`errors.${res.error}`) });
        }
      } catch {
        setMessage({ tone: "error", text: t("errors.unexpected") });
      }
    });

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <fieldset className="flex flex-col gap-2 lacquer rounded-card p-4">
        <legend className="px-1 font-bold">{t("switches")}</legend>
        <Toggle label={t("keys.missionsEnabled")} checked={draft["missions.enabled"]} onChange={(v) => update("missions.enabled", v)} />
        <Toggle label={t("keys.shopEnabled")} checked={draft["shop.enabled"]} onChange={(v) => update("shop.enabled", v)} />
        <Toggle label={t("keys.premiumEnabled")} checked={draft["shop.premiumEnabled"]} onChange={(v) => update("shop.premiumEnabled", v)} />
        <p className="text-xs text-text-muted">{t("premiumHint")}</p>
      </fieldset>

      <fieldset className="flex flex-col gap-3 lacquer rounded-card p-4">
        <legend className="px-1 font-bold">{t("keys.dailyTiers")}</legend>
        <Toggle label={t("keys.dailyEnabled")} checked={draft["daily.enabled"]} onChange={(v) => update("daily.enabled", v)} />
        <p className="text-xs text-text-muted">{t("dailyHint", { max: MAX_DAILY_TIERS })}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberField label={t("keys.dailyBonusFirst")} value={dailyBonus.first} onChange={(v) => update("daily.bonus", { ...dailyBonus, first: v })} min={0} max={1_000} />
          <NumberField label={t("keys.dailyBonusStep")} value={dailyBonus.step} onChange={(v) => update("daily.bonus", { ...dailyBonus, step: v })} min={0} max={1_000} />
          <NumberField label={t("keys.dailyBonusMax")} value={dailyBonus.max} onChange={(v) => update("daily.bonus", { ...dailyBonus, max: v })} min={0} max={10_000} />
        </div>
        <p className="text-xs text-text-muted">{t("dailyBonusHint")}</p>
        {dailyTiers.map((tier, i) => (
          <div key={i} className="flex flex-col gap-2 border-t border-border pt-3">
            <div className="grid items-end gap-3 sm:grid-cols-[10rem_auto]">
              <NumberField label={t("keys.dailyTierZeni", { day: i + 1 })} value={tier.zeni} onChange={(v) => setDailyTier(i, { ...tier, zeni: v })} min={1} max={100_000} />
              {dailyTiers.length > 1 && (
                <Button type="button" variant="danger" size="sm" className="justify-self-start" onClick={() => update("daily.tiers", dailyTiers.filter((_, j) => j !== i))}>
                  {t("removeDailyTier", { day: i + 1 })}
                </Button>
              )}
            </div>
            {tier.boosters.map((line, k) => (
              <div key={k} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_auto]">
                <SelectField
                  label={t("keys.dailyTierBooster")}
                  value={line.slug}
                  onChange={(v) => setBoosterLine(i, k, { ...line, slug: v })}
                  options={boosterOptions(line.slug)}
                />
                <NumberField label={t("keys.dailyTierBoosters", { day: i + 1 })} value={line.count} onChange={(v) => setBoosterLine(i, k, { ...line, count: v })} min={1} max={100} />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setDailyTier(i, { ...tier, boosters: tier.boosters.filter((_, j) => j !== k) })}
                >
                  {t("removeDailyBooster")}
                </Button>
              </div>
            ))}
            {tier.boosters.length < MAX_DAILY_BOOSTER_LINES && boosterTypes.length > tier.boosters.length && (
              <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => addBoosterLine(i)}>
                {t("addDailyBooster", { day: i + 1 })}
              </Button>
            )}
          </div>
        ))}
        {dailyTiers.length < MAX_DAILY_TIERS && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() => update("daily.tiers", [...dailyTiers, { zeni: dailyTiers.at(-1)?.zeni ?? 100, boosters: (dailyTiers.at(-1)?.boosters ?? []).map((b) => ({ ...b })) }])}
          >
            {t("addDailyTier")}
          </Button>
        )}
      </fieldset>

      <fieldset className="grid gap-4 lacquer rounded-card p-4 sm:grid-cols-2">
        <legend className="px-1 font-bold">{t("referral")}</legend>
        <div className="sm:col-span-2">
          <Toggle label={t("keys.referralEnabled")} checked={draft["referral.enabled"]} onChange={(v) => update("referral.enabled", v)} />
          <Toggle
            label={t("keys.requireVerified")}
            checked={draft["referral.requireVerified"]}
            onChange={(v) => update("referral.requireVerified", v)}
          />
        </div>
        <NumberField
          label={t("keys.attachWindowDays")}
          value={draft["referral.attachWindowDays"]}
          onChange={(v) => update("referral.attachWindowDays", v)}
          min={0}
          max={365}
        />
        <NumberField
          label={t("keys.maxPerMonth")}
          value={draft["referral.maxPerMonth"]}
          onChange={(v) => update("referral.maxPerMonth", v)}
          min={0}
          max={1_000}
        />
        <NumberField
          label={t("keys.minAccountAgeHours")}
          value={draft["referral.minAccountAgeHours"]}
          onChange={(v) => update("referral.minAccountAgeHours", v)}
          min={0}
          max={24 * 365}
        />
        <NumberField
          label={t("keys.minBoostersOpened")}
          value={draft["referral.minBoostersOpened"]}
          onChange={(v) => update("referral.minBoostersOpened", v)}
          min={0}
          max={10_000}
        />
        <SelectField
          label={t("keys.referrerLot")}
          value={draft["referral.referrerLotId"] ?? ""}
          onChange={(v) => update("referral.referrerLotId", v || null)}
          options={lotOptions}
        />
        <SelectField
          label={t("keys.refereeLot")}
          value={draft["referral.refereeLotId"] ?? ""}
          onChange={(v) => update("referral.refereeLotId", v || null)}
          options={lotOptions}
        />
      </fieldset>

      <fieldset className="flex flex-col gap-3 lacquer rounded-card p-4">
        <legend className="px-1 font-bold">{t("keys.milestones")}</legend>
        <p className="text-xs text-text-muted">{t("milestonesHint", { max: MAX_REFERRAL_MILESTONES })}</p>
        {milestones.map((m, i) => (
          <div key={i} className="grid items-end gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto]">
            <NumberField
              label={t("keys.milestoneReferrals")}
              value={m.referrals}
              onChange={(v) => setMilestone(i, { ...m, referrals: v })}
              min={1}
              max={1_000}
            />
            <SelectField
              label={t("keys.milestoneLot")}
              value={m.lotId}
              onChange={(v) => setMilestone(i, { ...m, lotId: v })}
              options={milestoneLotOptions}
            />
            <Button type="button" variant="danger" size="sm" onClick={() => removeMilestone(i)}>
              {t("removeMilestone", { count: m.referrals })}
            </Button>
          </div>
        ))}
        {milestones.length < MAX_REFERRAL_MILESTONES && lots.length > 0 && (
          <Button type="button" variant="secondary" size="sm" className="self-start" onClick={addMilestone}>
            {t("addMilestone")}
          </Button>
        )}
      </fieldset>

      <div className="flex flex-col gap-2">
        <Button type="submit" variant="primary" disabled={pending || !valid || changed.length === 0} className="self-start">
          {pending ? t("saving") : t("save")}
        </Button>
        <FormMessage message={message} />
      </div>
    </form>
  );
}
