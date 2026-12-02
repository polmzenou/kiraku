"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import type { DeckView } from "@/lib/battle/view";
import { STORY_NODE_KANJI } from "@/lib/story/types";
import type { StoryNodeView, StoryRewardView } from "@/lib/story/view";
import { startStoryBattleAction } from "@/server/actions/battle";
import { completeStoryNodeAction, type CompleteStoryNodeResult } from "@/server/actions/story";
import type { AbilityRules } from "../battle/AbilityGuide";
import { TeamPicker } from "../battle/TeamPicker";
import { useBattleError } from "../battle/useBattleError";
import { useCandidatePool } from "../battle/useCandidatePool";
import { ZeniCoin } from "../layout/ZeniCoin";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";

// Action qui lève (serveur injoignable, panne) : erreur traduite au lieu d'un écran d'erreur
const UNAVAILABLE = { ok: false, error: "UNAVAILABLE" } as const;

type Granted = Extract<CompleteStoryNodeResult, { ok: true }>;

/** Récompense annoncée d'un point ou d'un monde. */
export function RewardLine({ reward }: { reward: StoryRewardView }) {
  const t = useTranslations("story.reward");
  const parts = [
    reward.zeni > 0 && (
      <span key="z" className="inline-flex items-center gap-1 tabular-nums">
        <ZeniCoin size={14} />
        {t("zeni", { amount: reward.zeni })}
      </span>
    ),
    reward.boosters > 0 && (
      <span key="b">{reward.boosterName ? t("boosters", { count: reward.boosters, name: reward.boosterName }) : t("boostersPlain", { count: reward.boosters })}</span>
    ),
    reward.lot && <span key="l">{t("lot", { name: reward.lot })}</span>,
  ].filter(Boolean);
  if (parts.length === 0) return <p className="text-xs text-text-muted">{t("none")}</p>;
  return <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold text-kin">{parts}</p>;
}

/** Fiche d'un point : son contenu (dialogue, cinématique, coffre) ou le combat, et sa récompense. */
export function StoryNodeSheet({
  node,
  canFight,
  decks,
  abilities,
  onClose,
}: {
  node: StoryNodeView;
  canFight: boolean;
  decks: readonly DeckView[];
  abilities: AbilityRules;
  onClose: () => void;
}) {
  const t = useTranslations("story");
  const [granted, setGranted] = useState<Granted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const complete = () =>
    startTransition(async () => {
      setError(null);
      const res = await completeStoryNodeAction({ nodeId: node.id }).catch(() => UNAVAILABLE);
      if (!res.ok) return setError(t(`errors.${res.error}`));
      setGranted(res);
    });

  const title = (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" lang="ja" className="font-seal text-shu">
        {STORY_NODE_KANJI[node.kind]}
      </span>
      {node.title}
    </span>
  );

  return (
    <Sheet open onClose={onClose} title={title} wide>
      <p className="text-xs font-bold tracking-wider text-text-muted uppercase">
        {t(`kinds.${node.kind}`)} · {t(`states.${node.state}`)}
      </p>

      {node.state === "locked" && <p className="text-sm text-text-muted">{t("sheet.locked")}</p>}
      {node.state === "closed" && <p className="text-sm text-text-muted">{t("sheet.closed")}</p>}

      {granted ? (
        <Granted granted={granted} onClose={onClose} />
      ) : (
        (node.state === "open" || node.state === "done") && (
          <>
            {node.kind === "DIALOGUE" && node.content && <DialoguePlayer node={node} pending={pending} onFinish={node.state === "open" ? complete : onClose} />}
            {node.kind === "CINEMATIC" && node.content && <CinematicPlayer node={node} pending={pending} onFinish={node.state === "open" ? complete : onClose} />}
            {node.kind === "CHEST" && <Chest node={node} pending={pending} onOpen={complete} />}
            {node.enemies && <Fight node={node} canFight={canFight} decks={decks} abilities={abilities} />}
          </>
        )
      )}

      {!granted && node.state !== "done" && (
        <div className="flex flex-col gap-1 rounded-card border border-border bg-surface p-3">
          <p className="text-xs font-bold tracking-wider text-text-muted uppercase">{t("sheet.reward")}</p>
          <RewardLine reward={node.reward} />
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-control border border-shu/60 bg-surface p-3 text-sm text-shu">
          {error}
        </p>
      )}
    </Sheet>
  );
}

function Granted({ granted, onClose }: { granted: Granted; onClose: () => void }) {
  const t = useTranslations("story");
  const view = (g: Granted["reward"]): StoryRewardView => ({
    zeni: g.zeni,
    boosters: g.boosters.reduce((s, b) => s + b.count, 0),
    boosterName: null,
    lot: null,
  });
  return (
    <div role="status" className="flex flex-col items-center gap-3 rounded-card border border-kin/50 bg-[radial-gradient(80%_120%_at_50%_0%,color-mix(in_srgb,var(--color-kin)_14%,transparent),transparent_70%),var(--color-surface)] p-5 text-center">
      <p className="font-title text-xl font-extrabold text-kin">{t("sheet.cleared")}</p>
      <RewardLine reward={view(granted.reward)} />
      {granted.worldReward && (
        <>
          <p className="font-bold">{t("sheet.worldCleared")}</p>
          <RewardLine reward={view(granted.worldReward)} />
        </>
      )}
      <Button variant="primary" onClick={onClose}>
        {t("sheet.continue")}
      </Button>
    </div>
  );
}

/** Dialogue façon roman visuel : une réplique à la fois, portrait du casting, image facultative. */
function DialoguePlayer({ node, pending, onFinish }: { node: StoryNodeView; pending: boolean; onFinish: () => void }) {
  const t = useTranslations("story.sheet");
  const lines = node.content?.lines ?? [];
  const [i, setI] = useState(0);
  const line = lines[i];
  const last = i >= lines.length - 1;
  return (
    <div className="flex flex-col gap-3">
      {line?.imageUrl && (
        <div key={line.imageUrl} className="story-fade relative aspect-video overflow-hidden rounded-card border border-border">
          <Image src={line.imageUrl} alt="" fill sizes="(min-width: 768px) 640px, 100vw" className="object-cover" />
        </div>
      )}
      {line ? (
        <div key={i} className="story-fade flex items-start gap-3 rounded-card lacquer p-4">
          {line.speaker?.portraitUrl ? (
            <Image src={line.speaker.portraitUrl} alt="" width={56} height={56} className="size-14 shrink-0 rounded-full border border-kin/50 object-cover" />
          ) : null}
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-title font-extrabold">{line.speaker ? line.speaker.name : t("narrator")}</p>
            <p className="text-base whitespace-pre-line">{line.text}</p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-text-muted">{t("empty")}</p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-text-muted tabular-nums">{lines.length > 0 ? t("lineCount", { current: i + 1, total: lines.length }) : ""}</span>
        <div className="flex gap-2">
          {i > 0 && (
            <Button onClick={() => setI(i - 1)} disabled={pending}>
              {t("previous")}
            </Button>
          )}
          <Button variant="primary" disabled={pending} onClick={() => (last ? onFinish() : setI(i + 1))}>
            {last ? t("finish") : t("next")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Cinématique : plans en grand, en fondu, avec leur texte. */
function CinematicPlayer({ node, pending, onFinish }: { node: StoryNodeView; pending: boolean; onFinish: () => void }) {
  const t = useTranslations("story.sheet");
  const shots = node.content?.shots ?? [];
  const [i, setI] = useState(0);
  const shot = shots[i];
  const last = i >= shots.length - 1;
  return (
    <div className="flex flex-col gap-3">
      <div key={i} className="story-fade relative aspect-video overflow-hidden rounded-card border border-border bg-sumi">
        {shot?.imageUrl && <Image src={shot.imageUrl} alt="" fill sizes="(min-width: 768px) 640px, 100vw" className="object-cover" />}
        {shot?.text && (
          <p className="absolute inset-x-0 bottom-0 bg-[linear-gradient(0deg,rgb(15_16_25/0.85),transparent)] p-4 pt-10 text-base text-washi-paper whitespace-pre-line">
            {shot.text}
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-text-muted tabular-nums">{shots.length > 0 ? t("lineCount", { current: i + 1, total: shots.length }) : ""}</span>
        <Button variant="primary" disabled={pending} onClick={() => (last ? onFinish() : setI(i + 1))}>
          {last ? t("finish") : t("next")}
        </Button>
      </div>
    </div>
  );
}

function Chest({ node, pending, onOpen }: { node: StoryNodeView; pending: boolean; onOpen: () => void }) {
  const t = useTranslations("story.sheet");
  return (
    <div className="flex flex-col items-center gap-3 p-4">
      <span aria-hidden="true" lang="ja" className="relative flex size-20 items-center justify-center">
        <span className="story-halo absolute inset-0 rounded-full bg-kin/35 blur-lg" />
        <span className="relative font-seal text-5xl text-kin">宝</span>
      </span>
      {node.state === "open" ? (
        <Button variant="primary" disabled={pending} onClick={onOpen}>
          {t("openChest")}
        </Button>
      ) : (
        <p className="text-sm text-text-muted">{t("chestOpened")}</p>
      )}
    </div>
  );
}

/** Combat : d'où viennent les ennemis, puis le choix de l'équipe et la partie contre le bot du monde. */
function Fight({ node, canFight, decks, abilities }: { node: StoryNodeView; canFight: boolean; decks: readonly DeckView[]; abilities: AbilityRules }) {
  const t = useTranslations("story.sheet");
  const tRarity = useTranslations("rarity");
  const router = useRouter();
  const errorText = useBattleError();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const pool = useCandidatePool(picking);
  const enemies = node.enemies!;

  const start = (cardIds: string[]) =>
    startTransition(async () => {
      setError(null);
      const res = await startStoryBattleAction({ nodeId: node.id, cardIds }).catch(() => ({ ok: false as const, error: "UNAVAILABLE" as const, battleId: undefined }));
      if (res.ok) return router.push(`/combat/${res.battleId}`);
      if (res.error === "IN_BATTLE" && res.battleId) return router.push(`/combat/${res.battleId}`);
      setError(errorText(res.error));
    });

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-2 rounded-card lacquer p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-text-muted">{t("enemiesFrom")}</dt>
          <dd className="font-bold">{enemies.universes.length > 0 ? enemies.universes.join(", ") : t("anyUniverse")}</dd>
        </div>
        <div>
          <dt className="text-xs text-text-muted">{t("maxRarity")}</dt>
          <dd className="font-bold">{enemies.maxRarity ? tRarity(enemies.maxRarity as "COMMON") : t("noLimit")}</dd>
        </div>
        {enemies.fixed && <p className="text-xs text-shu sm:col-span-2">{t("fixedBoss")}</p>}
      </dl>
      {node.state === "done" && <p className="text-xs text-text-muted">{t("replayNoReward")}</p>}
      {canFight ? (
        <Button variant="primary" disabled={pending} onClick={() => setPicking(true)}>
          {t("chooseTeam")}
        </Button>
      ) : (
        <p className="text-sm text-text-muted">{t("guestFight")}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-shu">
          {error}
        </p>
      )}
      {picking && (
        <TeamPicker
          open
          onClose={() => setPicking(false)}
          pool={pool}
          decks={decks}
          abilities={abilities}
          pending={pending}
          confirmLabel={t("fight")}
          onConfirm={start}
        />
      )}
    </div>
  );
}
