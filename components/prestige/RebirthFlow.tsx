"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import type { CardView } from "@/lib/boosters/view";
import type { CollectionItem } from "@/lib/collection/view";
import { activePreselection } from "@/lib/prestige/passage";
import type { FrameStyle } from "@/lib/profile/frames";
import { previewRebirthAction, rebirthAction, type PrestigeActionError, type RebirthPreviewView, type RebirthResultView } from "@/server/actions/prestige";
import type { PrestigeCopyView } from "@/server/prestige/queries";
import { useReducedFx } from "../motion/MotionPreference";
import { useRefreshOnReturn } from "../realtime/refresh-on-return";
import { Button } from "../ui/Button";
import { PassageActives } from "./PassageActives";
import { PassageRecap } from "./PassageRecap";
import { PassageUpgrades } from "./PassageUpgrades";
import type { RarityInfo } from "./rarities";
import { RiteDialog } from "./RiteDialog";

export { departedByRarity, type RarityInfo } from "./rarities";

// Rites chargés à la demande : ils ne pèsent rien tant que le joueur ne passe pas
const RebirthRite = dynamic(() => import("./RebirthRite").then((m) => m.RebirthRite), { ssr: false });
const RebirthCinematic = dynamic(() => import("./RebirthCinematic").then((m) => m.RebirthCinematic), { ssr: false });

/** Rite joué après le passage (prestige.riteStyle) : bain d'encre ou cinématique de lumière. */
export type RiteStyle = "INK" | "CINEMATIC";

type Step = "intro" | "upgrades" | "actives" | "recap" | "rite";

type Refusal = Extract<Awaited<ReturnType<typeof previewRebirthAction>>, { ok: false }>;

/** Coche ou décoche un id, dans la limite des places (`room`). */
function toggled(prev: ReadonlySet<string>, id: string, room: boolean): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else if (room) next.add(id);
  return next;
}

const without = (prev: ReadonlySet<string>, gone: ReadonlySet<string>) => new Set([...prev].filter((id) => !gone.has(id)));

/**
 * Parcours du passage : les améliorations (cartes Prestige et gravées d'abord, puis n'importe quelle carte ordinaire),
 * les cartes Prestige actives (actuelles et nouvelles), le récapitulatif calculé par le serveur, la confirmation
 * maintenue, puis le rite 転生. Le serveur relit tout sous verrou : ce que voit le joueur n'est qu'une proposition, et
 * un choix refusé décoche ce qui n'est plus possible et ramène à son étape.
 */
export function RebirthFlow({
  reason,
  prestige,
  rules,
  copies,
  rarities,
  player,
  riteStyle,
  live,
}: {
  /** Pourquoi le joueur ne peut pas encore passer (seuils ou blocages) ; null : il peut. */
  reason: "locked" | "blocked" | null;
  prestige: number;
  /** Places du passage et niveau maximum (prestige.upgradeSlots, prestige.activeSlots, prestige.heritageMax). */
  rules: { upgradeSlots: number; activeSlots: number; heritageMax: number };
  /** Cartes Prestige et gravées du joueur (vide tant qu'il ne peut pas passer). */
  copies: PrestigeCopyView[];
  rarities: RarityInfo[];
  player: { username: string; image: string | null; frame: FrameStyle | null; agreement: "MASC" | "FEM" };
  riteStyle: RiteStyle;
  /** Faux : aperçu de l'équipe, prestige coupé (prestige.staffLiveWhenDisabled) ; récapitulatif sans bouton. */
  live: boolean;
}) {
  const t = useTranslations("prestige.flow");
  const tErr = useTranslations("prestige.errors");
  const tInk = useTranslations("prestige.rite");
  const tCine = useTranslations("prestige.cinematic");
  const router = useRouter();
  const reduced = useReducedFx();
  const [step, setStep] = useState<Step>("intro");
  const [upgradeCopies, setUpgradeCopies] = useState<Set<string>>(() => new Set());
  // Cartes cochées à l'amélioration, avec leur vue : l'étape des actives les montre en nouvelles cartes Prestige
  const [upgradeCards, setUpgradeCards] = useState<Map<string, CardView>>(() => new Map());
  const [activeCopies, setActiveCopies] = useState<Set<string>>(() => new Set());
  const [activeCards, setActiveCards] = useState<Set<string>>(() => new Set());
  // Actives retouchées par le joueur : elles ne sont plus reproposées d'office en revenant sur leur étape
  const [activesTouched, setActivesTouched] = useState(false);
  const [preview, setPreview] = useState<RebirthPreviewView | null>(null);
  const [result, setResult] = useState<RebirthResultView | null>(null);
  const [error, setError] = useState<PrestigeActionError | "UNAVAILABLE" | null>(null);
  // Cartes et exemplaires décochés par le serveur (plus possibles)
  const [dropped, setDropped] = useState(0);
  const [pending, startTransition] = useTransition();
  // Page laissée ouverte (onglet oublié, téléphone en veille) : seuils et blocages relus au retour du joueur, tant
  // qu'il n'a pas commencé le parcours (choix, récapitulatif et rite ne sont jamais dérangés ; le serveur revérifie tout)
  useRefreshOnReturn(step === "intro");

  const ready = reason === null;
  const upgradesFull = upgradeCopies.size + upgradeCards.size >= rules.upgradeSlots;
  const activesFull = activeCopies.size + activeCards.size >= rules.activeSlots;
  const withActives = rules.activeSlots > 0;
  const selection = { upgradeCopyIds: [...upgradeCopies], upgradeCardIds: [...upgradeCards.keys()], activeCopyIds: [...activeCopies], activeCardIds: [...activeCards] };
  // Cartes Prestige qui peuvent être actives : actives ou dormantes aujourd'hui, en collection (libérées et gravées non)
  const candidates = copies.filter((c) => c.printing === null && c.status === "COLLECTION" && (c.tradeState === "ACTIVE" || c.tradeState === "DORMANT"));
  // Cartes Prestige qui dormiront après le passage, nommées au récapitulatif : celles qui ne sont pas cochées actives
  const dormantNames = [
    ...[...upgradeCards.values()].filter((c) => !activeCards.has(c.cardId)).map((c) => c.name),
    ...candidates.filter((c) => !activeCopies.has(c.userCardId)).map((c) => c.card.name),
  ];

  const go = (next: Step) => {
    setError(null);
    setDropped(0);
    setStep(next);
  };

  const toggleUpgradeCard = (card: CollectionItem) =>
    setUpgradeCards((prev) => {
      const next = new Map(prev);
      if (next.has(card.cardId)) next.delete(card.cardId);
      else if (!upgradesFull) next.set(card.cardId, card);
      return next;
    });
  const toggleActive = (set: typeof setActiveCopies, id: string) => {
    setActivesTouched(true);
    set((prev) => toggled(prev, id, !activesFull));
  };

  // Arrivée sur les actives : proposées d'office (ce qu'il vient d'améliorer, puis ses autres actives) tant que le
  // joueur n'y a pas touché ; sinon, seules les cartes décochées à l'amélioration en sortent
  const openActives = () => {
    if (activesTouched) setActiveCards((prev) => new Set([...prev].filter((id) => upgradeCards.has(id))));
    else {
      const pre = activePreselection(
        {
          upgraded: candidates.filter((c) => upgradeCopies.has(c.userCardId)).map((c) => c.userCardId),
          promoted: [...upgradeCards.keys()],
          currentActives: candidates.filter((c) => c.tradeState === "ACTIVE").map((c) => c.userCardId),
        },
        rules.activeSlots,
      );
      setActiveCopies(new Set(pre.copyIds));
      setActiveCards(new Set(pre.cardIds));
    }
    go("actives");
  };

  // Choix refusé par le serveur : ce qui n'est plus possible est décoché, et le joueur revient à l'étape concernée
  const refused = (res: Refusal) => {
    setError(res.error);
    const cards = new Set(res.cardIds ?? []);
    const copyIds = new Set(res.copyIds ?? []);
    setDropped(cards.size + copyIds.size);
    if (res.error === "UPGRADE_INVALID") {
      setUpgradeCopies((prev) => without(prev, copyIds));
      setUpgradeCards((prev) => new Map([...prev].filter(([id]) => !cards.has(id))));
      // Une carte qui ne devient plus Prestige ne peut plus être active par sa carte
      setActiveCards((prev) => without(prev, cards));
      setStep("upgrades");
    } else if (res.error === "ACTIVE_INVALID") {
      setActiveCopies((prev) => without(prev, copyIds));
      setActiveCards((prev) => without(prev, cards));
      setActivesTouched(true);
      setStep(withActives ? "actives" : "upgrades");
    }
  };

  const openRecap = () =>
    startTransition(async () => {
      setError(null);
      setDropped(0);
      try {
        const res = await previewRebirthAction(selection);
        if (!res.ok) return refused(res);
        setPreview(res.preview);
        setStep("recap");
      } catch {
        // Coupure réseau ou erreur du serveur : rien n'a été écrit, on peut réessayer
        setError("UNAVAILABLE");
      }
    });

  const rebirth = () =>
    startTransition(async () => {
      if (!preview) return;
      setError(null);
      setDropped(0);
      try {
        const res = await rebirthAction({ ...selection, expectedPrestige: prestige, expectedZeni: preview.zeni, expectedLeaving: preview.leaving });
        if (!res.ok) {
          refused(res);
          // Collection changée depuis le récapitulatif : le joueur revoit son choix
          if (res.error === "STALE") setStep("upgrades");
          return;
        }
        setResult(res.result);
        setStep("rite");
      } catch {
        // Le passage a pu se faire avant la coupure : la page est relue (prestige, collection), retour au début
        setError("UNAVAILABLE");
        setStep("intro");
        router.refresh();
      }
    });

  if (step === "rite" && result) {
    // Échap referme le rite : la page, déjà rafraîchie par l'action, montre le nouveau prestige
    const close = () => {
      setResult(null);
      setStep("intro");
    };
    return riteStyle === "CINEMATIC" ? (
      <RiteDialog label={tCine("label")} onClose={close}>
        <RebirthCinematic result={result} rarities={rarities} username={player.username} agreement={player.agreement} />
      </RiteDialog>
    ) : (
      <RiteDialog label={tInk("label")} onClose={close}>
        {/* Prestige d'avant lu dans le résultat : la page rafraîchie par l'action porte déjà le nouveau */}
        <RebirthRite result={result} previous={result.prestige - 1} rarities={rarities} player={player} />
      </RiteDialog>
    );
  }

  const feedback = (
    <>
      {dropped > 0 && (
        <p role="status" className="text-sm font-bold text-shu">
          {t("dropped", { count: dropped })}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm font-bold text-shu">
          {tErr.has(error) ? tErr(error) : tErr("UNAVAILABLE")}
        </p>
      )}
    </>
  );

  if (step === "intro") {
    return (
      <section className="sticky bottom-[calc(var(--mobile-nav-height)+0.5rem)] z-10 flex flex-col gap-2">
        {feedback}
        <Button type="button" variant="primary" className="min-h-14 w-full" disabled={!ready} onClick={() => go("upgrades")}>
          {ready ? t("start", { slots: rules.upgradeSlots }) : reason === "blocked" ? t("blocked") : t("locked")}
        </Button>
      </section>
    );
  }

  if (step === "upgrades") {
    return (
      <PassageUpgrades
        copies={copies}
        slots={rules.upgradeSlots}
        heritageMax={rules.heritageMax}
        selectedCopies={upgradeCopies}
        selectedCards={new Set(upgradeCards.keys())}
        onToggleCopy={(id) => setUpgradeCopies((prev) => toggled(prev, id, !upgradesFull))}
        onToggleCard={toggleUpgradeCard}
        feedback={feedback}
        pending={pending}
        // Aucune place d'active réglée : tout dort, l'étape des actives n'a rien à proposer
        nextLabel={withActives ? t("upgrades.next") : t("actives.next")}
        onCancel={() => go("intro")}
        onNext={withActives ? openActives : openRecap}
      />
    );
  }

  if (step === "actives") {
    return (
      <PassageActives
        current={candidates}
        promoted={[...upgradeCards.values()]}
        upgradedCopies={upgradeCopies}
        released={copies.filter((c) => c.printing === null && c.tradeState === "RELEASED").length}
        slots={rules.activeSlots}
        selectedCopies={activeCopies}
        selectedCards={activeCards}
        onToggleCopy={(id) => toggleActive(setActiveCopies, id)}
        onToggleCard={(id) => toggleActive(setActiveCards, id)}
        feedback={feedback}
        pending={pending}
        onBack={() => go("upgrades")}
        onNext={openRecap}
      />
    );
  }

  return (
    <PassageRecap
      preview={preview!}
      dormantNames={dormantNames}
      activeSlots={rules.activeSlots}
      rarities={rarities}
      live={live}
      pending={pending}
      reduced={reduced}
      feedback={feedback}
      onHold={rebirth}
      onBack={() => go(withActives ? "actives" : "upgrades")}
    />
  );
}
