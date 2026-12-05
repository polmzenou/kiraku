"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { other } from "@/lib/battle/engine";
import { claimDelay, deadlineDelay, nextSkew, updateStep } from "@/lib/battle/live-sync";
import type { Action, BattleSetup, BattleState } from "@/lib/battle/types";
import type { BattleUpdateView, BattleView, RankedOutcomeView } from "@/lib/battle/view";
import { battleSinceAction, claimTimeoutAction, playAction } from "@/server/actions/battle";
import type { ClientAction } from "@/server/battle/battle-core";
import { useHoldAwake } from "../realtime/activity";
import { useRealtime } from "../realtime/RealtimeProvider";
import { usePoll } from "../realtime/usePoll";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { RankedResult } from "../ranked/RankedResult";
import { BattleResult, ShowResultButton } from "./BattleResult";
import { useLogLine } from "./useLogLine";
import { Tablets, ultimateTablet } from "./hud/Hud";
import { StageMenu } from "./hud/StageMenu";
import { Intro } from "./sequences/Intro";
import { Outro } from "./sequences/Outro";
import { BattleStage } from "./stage/BattleStage";
import { useBoardControls } from "./stage/useBoardControls";
import { useStageKit } from "./stage/useStageKit";
import { useBattleError } from "./useBattleError";

/** Pause avant la fin de tour automatique, une fois la dernière animation jouée : le joueur voit son dernier coup. */
const AUTO_END_TURN_MS = 1_200;

function toClient(a: Action): ClientAction {
  if (a.type === "ATTACK") return { type: "ATTACK", actor: a.actor, target: a.target };
  if (a.type === "TECHNIQUE") return a.target === undefined ? { type: "TECHNIQUE", actor: a.actor } : { type: "TECHNIQUE", actor: a.actor, target: a.target };
  if (a.type === "ULTIMATE") return a.target === undefined ? { type: "ULTIMATE", actor: a.actor } : { type: "ULTIMATE", actor: a.actor, target: a.target };
  return { type: a.type === "FORFEIT" ? "FORFEIT" : "END_TURN" };
}

/**
 * Partie en direct, sur la scène plein écran. Le client n'envoie que des intentions (version vue +
 * action) ; chaque réponse ou message temps réel apporte les événements à animer et l'état qui fait
 * foi. Une mise à jour qui ne part pas de notre version déclenche une resynchronisation depuis le journal.
 */
export function BattleBoard({ view }: { view: BattleView & { setup: BattleSetup; state: BattleState } }) {
  const t = useTranslations("battle");
  const router = useRouter();
  const { setup, mySide } = view;
  const opp = other(mySide);
  const { arena, level, speed, sound, arenaRef, director } = useStageKit(view.state, { setup, mySide, tier: view.tier });
  const { shown, animating, play } = director;

  const version = useRef(view.version);
  const [turnEndsAt, setTurnEndsAt] = useState(view.turnEndsAt);
  const [final, setFinal] = useState<{ finished: boolean; rewardZeni: number; ranked: RankedOutcomeView | null }>({
    finished: false,
    rewardZeni: 0,
    ranked: null,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  // Entrée seulement en début de partie : une partie reprise s'ouvre directement sur le plateau
  const [intro, setIntro] = useState(view.state.turn <= 1 && !view.state.finished);
  const claimed = useRef<string | null>(null);
  const errorText = useBattleError();
  const syncing = useRef(false);
  const line = useLogLine(setup, view.players);

  // Écart entre l'horloge du serveur et celle de l'appareil (ms), relevé à chaque réponse et message : l'encens et
  // la réclamation de fin de tour suivent l'heure du serveur, même sur un téléphone en avance ou en retard
  const [skew, setSkew] = useState(() => nextSkew(null, Date.parse(view.serverNow) - Date.now()));
  const measure = useCallback((serverNow: string) => {
    const sample = Date.parse(serverNow) - Date.now();
    setSkew((cur) => nextSkew(cur, sample));
  }, []);

  const apply = useCallback(
    (u: BattleUpdateView) => {
      version.current = u.version;
      setTurnEndsAt(u.turnEndsAt);
      if (u.finished) setFinal({ finished: true, rewardZeni: u.rewardZeni, ranked: u.ranked });
      play(u.events, u.state);
    },
    [play],
  );

  /** Rattrape tout ce qui s'est passé depuis notre version (rejoué côté serveur depuis le journal). */
  const resync = useCallback(async () => {
    if (syncing.current) return false;
    syncing.current = true;
    try {
      const res = await battleSinceAction({ battleId: view.id, version: version.current });
      if (res.ok) measure(res.serverNow);
      if (res.ok && res.update && res.update.version > version.current) {
        apply(res.update);
        return true;
      }
      return false;
    } catch {
      // Serveur injoignable : le prochain sondage réessaiera
      return false;
    } finally {
      syncing.current = false;
    }
  }, [apply, measure, view.id]);

  const receive = useCallback(
    (u: BattleUpdateView) => {
      if (u.serverNow) measure(u.serverNow);
      const step = updateStep(version.current, u);
      if (step === "resync") return void resync();
      if (step === "apply") apply(u);
    },
    [apply, measure, resync],
  );

  // Temps réel (connexion Ably partagée) si configuré, sinon sondage ; rien onglet caché, rattrapage
  // au retour et à chaque reconnexion
  const live = !final.finished;
  const { isLive, subscribe } = useRealtime();
  // En direct seulement si le canal de la partie est attaché (jeton refusé ou quota Ably : sondage normal)
  const connected = isLive({ battle: view.id });
  useHoldAwake(live);
  // Pendant mon tour, rien ne change côté serveur sans moi (l'échéance est réclamée à part) : le délai
  // s'allonge tant que rien de neuf n'arrive. En attendant l'adversaire, il reste au rythme de base.
  const myTurn = !shown.finished && shown.active === mySide;
  usePoll(resync, {
    seconds: view.pollSeconds,
    realtimeSeconds: view.realtime ? view.safetyPollSeconds : undefined,
    channel: { battle: view.id },
    enabled: live,
    backoff: myTurn,
  });
  useEffect(() => {
    if (!live || !view.realtime) return;
    return subscribe({ battle: view.id }, "update", (data) => receive(data as BattleUpdateView));
  }, [live, receive, subscribe, view.id, view.realtime]);
  // Abonnement tout juste posé : un coup joué pendant ce temps aurait pu passer entre les mailles
  const primed = useRef(false);
  useEffect(() => {
    if (!live || !connected || primed.current) return;
    primed.current = true;
    const id = setTimeout(() => void resync(), 2_000);
    return () => clearTimeout(id);
  }, [connected, live, resync]);

  const canAct = !intro && !shown.finished && shown.active === mySide && !animating && !pending;

  // Minuteur : à l'échéance (heure du serveur), n'importe quel joueur réclame la fin du tour (le serveur vérifie
  // l'échéance). Un seul délai par échéance, l'encens tenant sa propre horloge : le plateau ne se re-rend plus
  // quatre fois par seconde. `attempt` relance la réclamation, de plus en plus espacée, après un refus.
  const [due, setDue] = useState<{ endsAt: string; attempt: number } | null>(null);
  useEffect(() => {
    if (shown.finished || !turnEndsAt) return;
    const id = setTimeout(
      () => setDue((d) => (d && d.endsAt === turnEndsAt ? d : { endsAt: turnEndsAt, attempt: 0 })),
      deadlineDelay(turnEndsAt, Date.now(), skew),
    );
    return () => clearTimeout(id);
  }, [shown.finished, skew, turnEndsAt]);
  useEffect(() => {
    if (shown.finished || !due || due.endsAt !== turnEndsAt || claimed.current === turnEndsAt || animating) return;
    const wait = claimDelay(due.attempt);
    if (wait === null) return;
    const id = setTimeout(async () => {
      // Posée ici et pas avant l'attente : une animation qui démarre pendant ce délai l'annule sans bloquer la réclamation
      claimed.current = turnEndsAt;
      const res = await claimTimeoutAction({ battleId: view.id }).catch(() => null);
      // Action qui lève (serveur injoignable), ou échéance pas encore atteinte pour le serveur : réclamation rouverte,
      // nouvel essai un peu plus tard
      if (!res || (!res.ok && res.error === "TOO_EARLY")) {
        claimed.current = null;
        setDue((d) => (d && d.endsAt === due.endsAt ? { ...d, attempt: d.attempt + 1 } : d));
      }
      if (res?.ok && res.update) receive(res.update);
      else void resync();
    }, wait);
    return () => clearTimeout(id);
  }, [animating, due, receive, resync, shown.finished, turnEndsAt, view.id]);

  const send = async (action: ClientAction) => {
    setPending(true);
    setError(null);
    try {
      const res = await playAction({ battleId: view.id, version: version.current, action });
      if (res.ok) receive(res.update);
      else {
        if (res.error !== "STALE") setError(errorText(res.error));
        await resync();
      }
    } catch {
      setError(t("errors.UNAVAILABLE"));
    } finally {
      setPending(false);
    }
  };

  const controls = useBoardControls({ setup, shown, mySide, canAct, send: (a) => void send(toClient(a)) });

  // Plus aucune carte ne peut agir (toutes ont joué, ou actions du premier tour épuisées) : le tour se termine seul
  // après un court instant, au lieu d'attendre le minuteur, qui le compterait comme manqué (deux d'affilée valent un
  // abandon). Une seule fois par version : un refus ne relance pas la fin de tour en boucle.
  const autoEnded = useRef<number | null>(null);
  const nothingLeft = canAct && controls.ready.size === 0;
  const endTurnNow = useEffectEvent(() => {
    if (autoEnded.current === version.current) return;
    autoEnded.current = version.current;
    controls.endTurn();
  });
  useEffect(() => {
    if (!nothingLeft) return;
    const id = setTimeout(endTurnNow, AUTO_END_TURN_MS);
    return () => clearTimeout(id);
  }, [nothingLeft]);

  // Fin : le verdict au pinceau, puis le résultat (tout de suite en mouvement réduit)
  const over = final.finished && shown.finished && !animating;
  const [resultReady, setResultReady] = useState(false);
  // Bilan refermé (Échap, « Voir le plateau ») pour regarder la table finale ; un bouton le rouvre
  const [resultHidden, setResultHidden] = useState(false);
  useEffect(() => {
    if (!over) return;
    const id = setTimeout(() => setResultReady(true), level === "reduced" ? 0 : 2_200);
    return () => clearTimeout(id);
  }, [level, over]);

  const last = [...director.feed].reverse().find((f) => line(f.event));
  const hint = controls.hint ? t(`board.${controls.hint}`) : null;
  const ticker = error
    ? { text: error, tone: "error" as const }
    : canAct && hint
      ? { text: hint, tone: "mine" as const }
      : { text: last ? line(last.event) : (hint ?? t("log.empty")), tone: "hint" as const };
  const outcome = shown.winner === null ? "draw" : shown.winner === mySide ? "victory" : "defeat";
  const reason = shown.endReason ? t(`result.reason.${shown.endReason === "KO" && shown.winner !== mySide ? "KO_LOSS" : shown.endReason}`) : null;

  return (
    <div className="fixed inset-0 z-[45]">
      <BattleStage
        intro={intro}
        setup={setup}
        director={director}
        mySide={mySide}
        players={view.players}
        tier={view.tier}
        tiers={view.tiers}
        arena={arena}
        level={level}
        arenaRef={arenaRef}
        sound={sound.port}
        mine={{ selected: controls.selected, ready: controls.selected === null && canAct ? controls.ready : undefined, targets: controls.allyTargets, onPress: controls.pressMine }}
        theirs={{ targets: controls.enemyTargets, onPress: controls.pressTheirs }}
        ticker={ticker}
        timer={!intro && !shown.finished ? { endsAt: turnEndsAt, total: view.turnSeconds, skew } : null}
        tablets={
          <Tablets
            mode={controls.mode}
            attack={{ enabled: canAct && controls.selected !== null, onPress: () => controls.setMode("ATTACK") }}
            technique={{ technique: controls.technique, cost: controls.cost, enabled: controls.techniqueEnabled, onPress: controls.pressTechnique }}
            ultimate={ultimateTablet(controls)}
            end={{ enabled: canAct, pulse: controls.ready.size === 0, onPress: controls.endTurn }}
          />
        }
        menu={
          <StageMenu sound={{ enabled: sound.enabled, set: sound.setEnabled }} music={{ enabled: sound.music, set: sound.setMusic }} speed={speed}>
            <button type="button" className="menu-row" disabled={shown.finished || pending} onClick={() => setConfirmForfeit(true)}>
              <span>{t("board.forfeit")}</span>
            </button>
            <Link href="/combat" className="menu-row">
              <span>{t("result.back")}</span>
            </Link>
          </StageMenu>
        }
        overlay={
          intro ? (
            <Intro
              arena={arena}
              players={view.players}
              mySide={mySide}
              tiers={view.tiers}
              first={setup.first}
              level={level}
              deal={() => director.deal([opp, mySide].flatMap((side) => [0, 1, 2].map((index) => ({ side, index }))))}
              finishDeal={director.finishDeal}
              onDone={() => setIntro(false)}
              sound={sound.port}
            />
          ) : over ? (
            <Outro outcome={outcome} reason={reason} level={level} />
          ) : null
        }
      />

      <Sheet open={confirmForfeit} onClose={() => setConfirmForfeit(false)} title={t("board.forfeit")}>
        <p className="text-sm">{t("board.forfeitConfirm")}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirmForfeit(false)}>{t("board.cancel")}</Button>
          <Button
            variant="primary"
            onClick={() => {
              setConfirmForfeit(false);
              void send({ type: "FORFEIT" });
            }}
          >
            {t("board.forfeitYes")}
          </Button>
        </div>
      </Sheet>

      {over && resultReady && resultHidden && <ShowResultButton onPress={() => setResultHidden(false)} />}
      {over && resultReady && !resultHidden && (
        <BattleResult
          winner={shown.winner}
          mySide={mySide}
          reason={shown.endReason}
          rewardZeni={final.rewardZeni}
          onReplay={() => router.refresh()}
          onDismiss={() => setResultHidden(true)}
          requeueId={view.mode === "FRIEND" || view.mode === "STORY" ? undefined : view.id}
          storySlug={view.story?.slug}
          storyReward={view.story}
          ranked={
            final.ranked?.sides[mySide] && view.ladder ? (
              <RankedResult
                side={final.ranked.sides[mySide]!}
                won={shown.winner === null ? null : shown.winner === mySide}
                crushing={final.ranked.crushing}
                ladder={view.ladder}
                bot={view.players[1] !== null && "bot" in view.players[1]}
              />
            ) : null
          }
        />
      )}
    </div>
  );
}
