"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { STORY_CHARACTER_ROLES, type StoryCharacterRole } from "@/lib/story/types";
import { STORY_SETTING_KEYS, storySettingsSchema, type StorySettings } from "@/lib/settings/story-form";
import { changedSettingKeys } from "@/lib/settings/form";
import { updateStorySettings } from "@/server/actions/admin-settings";
import { deleteStoryCharacterAction, saveStoryCharacterAction, saveStoryWorldAction, type AdminStoryError } from "@/server/actions/admin-story";
import { Button } from "../../ui/Button";
import { FormMessage, NumberField, SelectField, TextField, Toggle } from "../fields";
import { SettingsSaveBar, useSettingsDraft } from "../SettingsSaveBar";
import { StoryImageDrop } from "./StoryImageDrop";

const UNAVAILABLE = { ok: false as const, error: "UNAVAILABLE" as const };

function useStoryError() {
  const t = useTranslations("admin.story.errors");
  return (e: AdminStoryError | "UNAVAILABLE") => (t.has(e) ? t(e) : t("UNAVAILABLE"));
}

/** Interrupteur du mode histoire (aussi sur /admin/fonctionnalites). */
export function StorySettingsForm({ initial }: { initial: StorySettings }) {
  const t = useTranslations("admin.story");
  const { draft, base, setDraft, saved } = useSettingsDraft(initial);
  const valid = storySettingsSchema.safeParse(draft).success;
  const changed = valid ? changedSettingKeys(STORY_SETTING_KEYS, base, draft) : [];
  return (
    <form className="flex max-w-2xl flex-col gap-3 lacquer rounded-card p-4" onSubmit={(e) => e.preventDefault()}>
      <Toggle label={t("enabled")} checked={draft["story.enabled"]} onChange={(v) => setDraft((d) => ({ ...d, "story.enabled": v }))} />
      <p className="-mt-2 text-xs text-text-muted">{t("enabledHint")}</p>
      <SettingsSaveBar valid={valid} changedLabels={changed.map(() => t("enabled"))} base={base} draft={draft} saved={saved} save={updateStorySettings} />
    </form>
  );
}

/** Nouveau monde : slug et nom ; le reste se règle dans l'éditeur, où l'on arrive aussitôt. */
export function NewWorldForm({ nextOrder }: { nextOrder: number }) {
  const t = useTranslations("admin.story");
  const errorText = useStoryError();
  const router = useRouter();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const create = () =>
    startTransition(async () => {
      setMessage(null);
      const res = await saveStoryWorldAction({
        id: null,
        slug: slug.trim(),
        name: { fr: name.trim(), en: "" },
        lore: { fr: "", en: "" },
        theme: "",
        backgroundUrl: null,
        imageWidth: 2048,
        imageHeight: 1152,
        active: false,
        sortOrder: nextOrder,
        enemyUniverseIds: [],
        enemyMinRarity: null,
        enemyMaxRarity: null,
        botMistakePct: null,
        rewardZeni: 0,
        rewardBoosterTypeId: null,
        rewardBoosters: 0,
        rewardLotId: null,
      }).catch(() => UNAVAILABLE);
      if (!res.ok) return setMessage(errorText(res.error));
      router.push(`/admin/histoire/${res.id}`);
    });
  return (
    <form
      className="flex flex-col gap-3 lacquer rounded-card p-4 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        create();
      }}
    >
      <TextField label={t("world.slug")} hint={t("world.slugHint")} value={slug} onChange={setSlug} maxLength={40} />
      <TextField label={t("world.nameFr")} value={name} onChange={setName} maxLength={80} />
      <Button type="submit" variant="primary" disabled={pending || !slug.trim() || !name.trim()}>
        {t("newWorld")}
      </Button>
      {message && <FormMessage message={{ tone: "error", text: message }} />}
    </form>
  );
}

export type CharacterRow = { id: string; key: string; name: { fr: string; en: string }; role: StoryCharacterRole; portraitUrl: string | null; sortOrder: number };

/** Casting original : guide, antagoniste, rivaux. Les personnages d'anime n'y figurent jamais. */
export function StoryCast({ characters }: { characters: CharacterRow[] }) {
  const t = useTranslations("admin.story.cast");
  const [editing, setEditing] = useState<CharacterRow | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {characters.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 lacquer rounded-card p-3">
            <span className="min-w-0">
              <span className="block truncate font-bold">{c.name.fr}</span>
              <span className="text-xs text-text-muted">
                {t(`roles.${c.role}`)} · {c.key}
              </span>
            </span>
            <Button size="sm" onClick={() => setEditing(c)}>
              {t("edit")}
            </Button>
          </li>
        ))}
      </ul>
      <CharacterForm
        key={editing?.id ?? "new"}
        initial={editing}
        nextOrder={characters.length}
        onDone={() => setEditing(null)}
      />
    </div>
  );
}

function CharacterForm({ initial, nextOrder, onDone }: { initial: CharacterRow | null; nextOrder: number; onDone: () => void }) {
  const t = useTranslations("admin.story.cast");
  const errorText = useStoryError();
  const [key, setKey] = useState(initial?.key ?? "");
  const [fr, setFr] = useState(initial?.name.fr ?? "");
  const [en, setEn] = useState(initial?.name.en ?? "");
  const [role, setRole] = useState<StoryCharacterRole>(initial?.role ?? "RIVAL");
  const [portrait, setPortrait] = useState<string | null>(initial?.portraitUrl ?? null);
  const [order, setOrder] = useState(initial?.sortOrder ?? nextOrder);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      const res = await saveStoryCharacterAction({ id: initial?.id ?? null, key: key.trim(), name: { fr: fr.trim(), en: en.trim() }, role, portraitUrl: portrait, sortOrder: order }).catch(
        () => UNAVAILABLE,
      );
      if (!res.ok) return setMessage({ tone: "error", text: errorText(res.error) });
      setMessage({ tone: "ok", text: t("saved") });
      if (!initial) {
        setKey("");
        setFr("");
        setEn("");
        setPortrait(null);
      }
      onDone();
    });
  const remove = () =>
    startTransition(async () => {
      if (!initial || !window.confirm(t("deleteConfirm", { name: initial.name.fr }))) return;
      const res = await deleteStoryCharacterAction({ id: initial.id }).catch(() => UNAVAILABLE);
      if (!res.ok) return setMessage({ tone: "error", text: errorText(res.error) });
      onDone();
    });

  return (
    <form
      className="grid gap-3 lacquer rounded-card p-4 md:grid-cols-[auto_1fr]"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <StoryImageDrop compact label={t("portrait")} value={portrait} onUploaded={(img) => setPortrait(img.url)} onClear={() => setPortrait(null)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={t("key")} hint={t("keyHint")} value={key} onChange={setKey} maxLength={24} />
        <SelectField label={t("role")} value={role} onChange={setRole} options={STORY_CHARACTER_ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) }))} />
        <TextField label={t("nameFr")} value={fr} onChange={setFr} maxLength={80} />
        <TextField label={t("nameEn")} value={en} onChange={setEn} maxLength={80} />
        <NumberField label={t("order")} value={order} onChange={setOrder} min={0} max={10_000} />
        <div className="flex flex-wrap items-end gap-2">
          <Button type="submit" variant="primary" disabled={pending || !key.trim() || !fr.trim()}>
            {initial ? t("save") : t("add")}
          </Button>
          {initial && (
            <>
              <Button type="button" disabled={pending} onClick={onDone}>
                {t("cancel")}
              </Button>
              <Button type="button" disabled={pending} onClick={remove}>
                {t("delete")}
              </Button>
            </>
          )}
        </div>
        {message && (
          <div className="sm:col-span-2">
            <FormMessage message={message} />
          </div>
        )}
      </div>
    </form>
  );
}
