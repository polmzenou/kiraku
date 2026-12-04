"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DeckView } from "@/lib/battle/view";
import type { NodeState } from "@/lib/story/graph";
import { edgePath, edgeSamples, lanternAt, type MapPoint } from "@/lib/story/path";
import { STORY_NODE_KANJI } from "@/lib/story/types";
import type { StoryMapView, StoryNodeView } from "@/lib/story/view";
import type { AbilityRules } from "../battle/AbilityGuide";
import { RewardLine } from "./RewardLine";
import { StoryDialogueScene } from "./StoryDialogueScene";
import { StoryNodeSheet } from "./StoryNodeSheet";
import "./story.css";

const WALK_MS = 900;

const reducedMotion = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced");

const NODE_TONE: Record<NodeState, string> = {
  done: "border-kin bg-kin text-sumi",
  open: "border-washi-paper bg-sumi/85 text-washi-paper",
  locked: "border-washi-paper/35 bg-sumi/60 text-washi-paper/45",
  closed: "border-washi-paper/20 bg-sumi/50 text-washi-paper/30 line-through",
};

/**
 * Carte d'un monde : le fond peint, le tracé entre les points (même courbe que le rouleau de l'expédition), les
 * points (validés, ouverts, verrouillés, fermés) et la lanterne de Kiraku-kun sur le dernier point validé. Choisir un
 * point ouvert y mène la lanterne le long du tracé, puis ouvre sa fiche ; un dialogue se joue sur la carte même
 * (StoryDialogueScene). Sur mobile, la carte défile à l'horizontale. Seule la récompense de fin du monde s'annonce.
 */
export function StoryMap({ view, decks, abilities, canFight }: { view: StoryMapView; decks: readonly DeckView[]; abilities: AbilityRules; canFight: boolean }) {
  const t = useTranslations("story");
  const { width, height } = view.world;
  const byId = useMemo(() => new Map(view.nodes.map((n) => [n.id, n])), [view.nodes]);
  const edges = useMemo(
    () =>
      view.edges.flatMap((e) => {
        const from = byId.get(e.from);
        const to = byId.get(e.to);
        if (!from || !to) return [];
        const samples = edgeSamples(from, to, e.waypoints);
        return [{ ...e, samples, d: edgePath(samples), walked: from.state === "done" && to.state === "done", reachable: from.state === "done" && to.state === "open" }];
      }),
    [view.edges, byId],
  );

  const start = view.lanternNodeId ? byId.get(view.lanternNodeId) : undefined;
  const [lantern, setLantern] = useState<{ nodeId: string | null; at: MapPoint | null }>({ nodeId: start?.id ?? null, at: start ?? null });
  const [walking, setWalking] = useState(false);
  const [selected, setSelected] = useState<StoryNodeView | null>(null);
  const frame = useRef<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Données rafraîchies (point validé) : la lanterne suit le dernier point validé
  const [seenLantern, setSeenLantern] = useState(view.lanternNodeId);
  if (seenLantern !== view.lanternNodeId) {
    setSeenLantern(view.lanternNodeId);
    if (!walking && start) setLantern({ nodeId: start.id, at: start });
  }

  // Carte plus large que l'écran (mobile) : la lanterne au milieu à l'arrivée
  useEffect(() => {
    const el = scroller.current;
    if (!el || !start || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft = (start.x / width) * el.scrollWidth - el.clientWidth / 2;
  }, [start, width]);

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  const choose = (node: StoryNodeView) => {
    if (walking) return;
    const edge = edges.find((e) => e.from === lantern.nodeId && e.to === node.id);
    if (node.state !== "open" || !edge || reducedMotion()) {
      if (node.state === "open" || node.state === "done") setLantern({ nodeId: node.id, at: node });
      setSelected(node);
      return;
    }
    // La lanterne suit le tracé jusqu'au point, puis la fiche s'ouvre
    setWalking(true);
    let begin: number | null = null;
    const step = (now: number) => {
      begin ??= now;
      const p = Math.min(1, (now - begin) / WALK_MS);
      const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      setLantern({ nodeId: p < 1 ? lantern.nodeId : node.id, at: lanternAt(edge.samples, eased) });
      if (p < 1) frame.current = requestAnimationFrame(step);
      else {
        frame.current = null;
        setWalking(false);
        setSelected(node);
      }
    };
    frame.current = requestAnimationFrame(step);
  };

  const done = view.nodes.filter((n) => n.state === "done").length;
  // Dialogue ouvert ou déjà validé : joué sur la carte ; verrouillé ou fermé, la fiche dit pourquoi
  const current = selected ? (byId.get(selected.id) ?? selected) : null;
  const scene = current?.kind === "DIALOGUE" && current.content && (current.state === "open" || current.state === "done") ? current : null;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <section aria-labelledby="story-map-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="story-map-title" className="font-heading text-2xl font-extrabold">
          {view.world.name}
        </h2>
        {view.world.lore && <p className="max-w-prose text-sm text-text-muted">{view.world.lore}</p>}
        <p className="text-sm font-bold tabular-nums" role="status">
          {view.completed ? t("map.completed") : t("map.progress", { done, total: view.nodes.length })}
        </p>
        {!view.completed && (view.worldReward.zeni > 0 || view.worldReward.boosters > 0 || view.worldReward.lot) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="text-text-muted">{t("map.worldReward")}</span>
            <RewardLine reward={view.worldReward} />
          </div>
        )}
      </div>

      <div className="relative">
        <div ref={scroller} className="overflow-x-auto overscroll-x-contain rounded-hero border border-border bg-sumi shadow-raised">
          <div className="relative w-full min-w-[56rem] lg:min-w-0" style={{ aspectRatio: `${width} / ${height}` }}>
            {view.world.backgroundUrl ? (
              <Image src={view.world.backgroundUrl} alt="" fill sizes="(min-width: 1024px) 1024px, 56rem" className="object-cover" priority />
            ) : (
              <span aria-hidden="true" className="absolute inset-0 opacity-20" style={{ background: "var(--wagara)" }} />
            )}
            {/* Tracé : liseré sombre pour la lisibilité, pointillés pour l'avenir, or pour le chemin fait */}
            <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 size-full overflow-visible">
              {edges.map((e) => (
                <g key={`${e.from}>${e.to}`}>
                  <path d={e.d} fill="none" stroke="rgb(15 16 25 / 0.5)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  {e.walked ? (
                    <>
                      <path d={e.d} fill="none" stroke="rgb(217 181 86 / 0.3)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                      <path d={e.d} fill="none" stroke="var(--color-kin)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </>
                  ) : (
                    <path
                      d={e.d}
                      fill="none"
                      stroke={e.reachable ? "rgb(243 236 223 / 0.9)" : "rgb(243 236 223 / 0.4)"}
                      strokeWidth="2"
                      strokeDasharray="5 6"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </g>
              ))}
            </svg>

            {view.nodes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => choose(n)}
                aria-label={t("map.nodeLabel", { title: n.title, kind: t(`kinds.${n.kind}`), state: t(`states.${n.state}`) })}
                className="absolute flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ai"
                style={{ left: pct(n.x, width), top: pct(n.y, height), scale: 0.7 + 0.3 * n.depth }}
              >
                {n.state === "open" && <span aria-hidden="true" className="story-halo absolute size-14 rounded-full bg-kin/45 blur-md" />}
                <span
                  aria-hidden="true"
                  lang="ja"
                  className={`relative flex size-10 items-center justify-center rounded-full border-2 font-seal text-lg shadow-raised ${NODE_TONE[n.state]} ${
                    n.kind === "BOSS" ? "size-12 text-xl" : ""
                  }`}
                >
                  {n.state === "locked" ? "封" : STORY_NODE_KANJI[n.kind]}
                </span>
              </button>
            ))}

            {lantern.at && (
              <div
                aria-hidden="true"
                className="story-lantern"
                data-walking={walking || undefined}
                style={{ left: pct(lantern.at.x, width), top: pct(lantern.at.y, height), ["--ld" as string]: 0.7 + 0.3 * lantern.at.depth }}
              >
                <span className="story-halo absolute -top-3 left-1/2 size-12 -translate-x-1/2 rounded-full bg-kin/40 blur-md" />
                <svg viewBox="0 0 20 28" width="20" height="28" className="story-flicker relative text-kin drop-shadow-[0_0_6px_rgb(217_181_86/0.8)]">
                  <path d="M7 2h6M10 2v2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  <rect x="3" y="4" width="14" height="18" rx="7" fill="currentColor" />
                  <path d="M3.5 10h13M3.5 16h13" stroke="#5b3a1a" strokeWidth="1" opacity="0.5" />
                  <path d="M7 24h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </div>
            )}
          </div>
        </div>
        {scene && (
          <StoryDialogueScene
            key={scene.id}
            node={scene}
            backgroundUrl={view.world.backgroundUrl}
            focusX={(scene.x / width) * 100}
            onClose={() => setSelected(null)}
          />
        )}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        {(["COMBAT", "ELITE", "BOSS", "DIALOGUE", "CINEMATIC", "CHEST"] as const).map((k) => (
          <li key={k} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" lang="ja" className="font-seal text-sm text-text">
              {STORY_NODE_KANJI[k]}
            </span>
            {t(`kinds.${k}`)}
          </li>
        ))}
      </ul>

      {selected && !scene && (
        <StoryNodeSheet
          key={selected.id}
          node={byId.get(selected.id) ?? selected}
          canFight={canFight}
          decks={decks}
          abilities={abilities}
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  );
}
