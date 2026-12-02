"use client";

import { useTranslations } from "next-intl";
import { ACHIEVEMENT_RANKS, RANK_SEAL, type AchievementRank } from "@/lib/achievements/catalog";
import { normalizeGoals } from "@/lib/achievements/evaluate";
import { RANK_STYLE } from "@/lib/achievements/style";
import { ACHIEVEMENT_SETTING_KEYS, achievementSettingsSchema, type AchievementSettingsForm as Settings } from "@/lib/settings/achievements-form";
import { changedSettingKeys } from "@/lib/settings/form";
import { updateAchievementSettings } from "@/server/actions/admin-settings";
import { inputClass, SelectField, Toggle } from "./fields";
import { SettingsSaveBar, useSettingsDraft } from "./SettingsSaveBar";

export type AdminAchievementRow = {
  key: string;
  rank: AchievementRank;
  name: string;
  /** Description avec le seuil du catalogue. */
  desc: string;
  defaultGoal: number;
  adjustable: boolean;
  /** Joueurs qui l'ont débloqué. */
  unlocked: number;
};

export type AdminAchievementGroup = { category: string; kanji: string; title: string; rows: AdminAchievementRow[] };

const LABEL_KEY = {
  "achievements.enabled": "enabled",
  "achievements.goals": "goals",
  "achievements.disabled": "disabled",
  "achievements.rewards": "rewards",
  "achievements.rewardBoosterSlug": "rewardBoosterSlug",
} as const satisfies Record<keyof Settings, string>;

/** Succès : interrupteur, récompenses par rang, seuil de chaque succès réglable (vide = catalogue) et succès actifs. */
export function AchievementSettingsForm({
  initial,
  groups,
  boosterTypes,
}: {
  initial: Settings;
  groups: AdminAchievementGroup[];
  boosterTypes: { slug: string; name: string }[];
}) {
  const t = useTranslations("admin.achievements");
  const { draft, base, setDraft, saved } = useSettingsDraft(initial);
  const normalized: Settings = { ...draft, "achievements.goals": normalizeGoals(draft["achievements.goals"]) };
  const valid = achievementSettingsSchema.safeParse(normalized).success && Object.values(draft["achievements.goals"]).every((g) => Number.isInteger(g) && g >= 1);
  const changed = valid ? changedSettingKeys(ACHIEVEMENT_SETTING_KEYS, base, normalized) : [];
  const disabled = new Set(draft["achievements.disabled"]);

  const setGoal = (key: string, value: number) =>
    setDraft((d) => {
      const goals = { ...d["achievements.goals"] };
      if (Number.isNaN(value)) delete goals[key];
      else goals[key] = value;
      return { ...d, "achievements.goals": goals };
    });
  const setReward = (rank: AchievementRank, field: "zeni" | "boosters", value: number) =>
    setDraft((d) => {
      const rewards = { ...d["achievements.rewards"] };
      const key = String(rank) as keyof typeof rewards;
      const current = rewards[key] ?? { zeni: 0, boosters: 0 };
      rewards[key] = { ...current, [field]: Number.isNaN(value) ? 0 : value };
      return { ...d, "achievements.rewards": rewards };
    });
  const setActive = (key: string, active: boolean) =>
    setDraft((d) => {
      const off = new Set(d["achievements.disabled"]);
      if (active) off.delete(key);
      else off.add(key);
      return { ...d, "achievements.disabled": [...off] };
    });

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => e.preventDefault()}>
      <div className="lacquer flex flex-col gap-2 rounded-card p-4">
        <Toggle label={t("settings.enabled")} checked={draft["achievements.enabled"]} onChange={(v) => setDraft((d) => ({ ...d, "achievements.enabled": v }))} />
        <p className="text-xs text-text-muted">{t("settings.enabledHint")}</p>
      </div>

      <fieldset className="lacquer flex flex-col gap-3 rounded-card p-4">
        <legend className="px-1 font-bold">{t("settings.rewards")}</legend>
        <p className="text-xs text-text-muted">{t("settings.rewardsHint")}</p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {ACHIEVEMENT_RANKS.map((rank) => {
            const reward = draft["achievements.rewards"][String(rank) as "1"] ?? { zeni: 0, boosters: 0 };
            return (
              <li key={rank} className="flex items-center gap-3 rounded-control border border-border bg-surface p-3">
                <span aria-hidden="true" lang="ja" className={`flex size-9 shrink-0 items-center justify-center rounded-control border font-seal ${RANK_STYLE[rank].seal}`}>
                  {RANK_SEAL[rank]}
                </span>
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
                  {t("settings.rewardZeni", { rank })}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={1_000_000}
                    step={1}
                    value={reward.zeni}
                    onChange={(e) => setReward(rank, "zeni", e.target.valueAsNumber)}
                    className={`${inputClass} tabular-nums`}
                  />
                </label>
                <label className="flex w-24 shrink-0 flex-col gap-1 text-xs">
                  {t("settings.rewardBoosters")}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={20}
                    step={1}
                    value={reward.boosters}
                    onChange={(e) => setReward(rank, "boosters", e.target.valueAsNumber)}
                    className={`${inputClass} tabular-nums`}
                  />
                </label>
              </li>
            );
          })}
        </ul>
        <div className="max-w-sm">
          <SelectField
            label={t("settings.rewardBoosterSlug")}
            value={draft["achievements.rewardBoosterSlug"]}
            options={boosterTypes.map((b) => ({ value: b.slug, label: b.name }))}
            onChange={(v) => setDraft((d) => ({ ...d, "achievements.rewardBoosterSlug": v }))}
          />
        </div>
      </fieldset>

      {groups.map((group) => (
        <section key={group.category} className="flex flex-col gap-2">
          <h3 className="flex items-baseline gap-2 font-title text-lg font-bold">
            <span aria-hidden="true" lang="ja" className="font-seal text-shu">
              {group.kanji}
            </span>
            {group.title}
          </h3>
          <ul className="flex flex-col gap-2">
            {group.rows.map((row) => {
              const goal = draft["achievements.goals"][row.key];
              const active = !disabled.has(row.key);
              return (
                <li key={row.key} className={`flex flex-wrap items-center gap-3 rounded-control border border-border bg-surface p-3 ${active ? "" : "opacity-60"}`}>
                  <span aria-hidden="true" lang="ja" className={`flex size-9 shrink-0 items-center justify-center rounded-control border font-seal ${RANK_STYLE[row.rank].seal}`}>
                    {RANK_SEAL[row.rank]}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-bold">{row.name}</span>
                    <span className="text-xs text-text-muted">{row.desc}</span>
                    <span className="text-xs text-text-muted">
                      <code className="font-sans">{row.key}</code> · {t("unlocked", { count: row.unlocked })}
                    </span>
                  </div>
                  <div className="w-32 shrink-0">
                    {row.adjustable ? (
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={100_000_000}
                        step={1}
                        value={goal ?? ""}
                        placeholder={String(row.defaultGoal)}
                        aria-label={t("goalLabel", { name: row.name })}
                        aria-invalid={goal !== undefined && (!Number.isInteger(goal) || goal < 1) ? true : undefined}
                        onChange={(e) => setGoal(row.key, e.target.value === "" ? Number.NaN : e.target.valueAsNumber)}
                        className={`${inputClass} tabular-nums`}
                      />
                    ) : (
                      <span className="text-xs text-text-muted">{t("fixed")}</span>
                    )}
                  </div>
                  <Toggle label={t("active")} checked={active} onChange={(v) => setActive(row.key, v)} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <SettingsSaveBar valid={valid} changedLabels={changed.map((k) => t(`settings.${LABEL_KEY[k]}`))} base={base} draft={normalized} saved={saved} save={updateAchievementSettings} />
    </form>
  );
}
