"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { edgePath, edgeSamples } from "@/lib/story/path";
import {
  STORY_NODE_KANJI,
  STORY_NODE_KINDS,
  isFightKind,
  type StoryContent,
  type StoryEdgeInput,
  type StoryNodeInput,
  type StoryNodeKind,
  type StoryWorldInput,
} from "@/lib/story/types";
import { deleteStoryWorldAction, saveStoryGraphAction, saveStoryWorldAction, type AdminStoryError } from "@/server/actions/admin-story";
import { Button } from "../../ui/Button";
import { inputClass } from "../../ui/Field";
import { FormMessage, NumberField, OptionalNumberField, SelectField, TextField, Toggle } from "../fields";
import { StoryImageDrop } from "./StoryImageDrop";

const UNAVAILABLE = { ok: false as const, error: "UNAVAILABLE" as const };

type Option = { id: string; name: string };
type Mode = "move" | "add" | "link";
type Selection = { kind: "node"; key: string } | { kind: "edge"; from: string; to: string } | null;

export type StoryEditorProps = {
  world: StoryWorldInput & { id: string };
  nodes: StoryNodeInput[];
  edges: StoryEdgeInput[];
  completions: number;
  rarities: string[];
  universes: Option[];
  boosters: Option[];
  lots: Option[];
  characters: Option[];
  readOnly: boolean;
};

const round = (n: number) => Math.round(n * 10) / 10;

function newNode(key: string, kind: StoryNodeKind, x: number, y: number): StoryNodeInput {
  return {
    key,
    kind,
    x: round(x),
    y: round(y),
    depth: 1,
    title: { fr: key, en: "" },
    content: { lines: [], shots: [] },
    exclusive: false,
    enemyUniverseIds: [],
    enemyMaxRarity: null,
    bossCardIds: [],
    rewardZeni: 0,
    rewardBoosterTypeId: null,
    rewardBoosters: 0,
    rewardLotId: null,
  };
}

/**
 * Éditeur d'un monde de l'histoire : réglages et image de fond, puis la carte. Modes : Déplacer (glisser les points
 * et les points de courbe, choisir un point ou un tracé), Ajouter (clic sur la carte), Relier (point A puis point B).
 * Un seul bouton enregistre le monde puis son graphe.
 */
export function StoryWorldEditor(props: StoryEditorProps) {
  const t = useTranslations("admin.story");
  const tErr = useTranslations("admin.story.errors");
  const router = useRouter();
  const [world, setWorld] = useState(props.world);
  const [nodes, setNodes] = useState(props.nodes);
  const [edges, setEdges] = useState(props.edges);
  const [mode, setMode] = useState<Mode>("move");
  const [selection, setSelection] = useState<Selection>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ type: "node"; key: string } | { type: "waypoint"; from: string; to: string; index: number } | null>(null);

  const W = world.imageWidth;
  const H = world.imageHeight;
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.key, n])), [nodes]);
  const errorText = (e: AdminStoryError | "UNAVAILABLE") => (tErr.has(e) ? tErr(e) : tErr("UNAVAILABLE"));
  const set = (patch: Partial<Omit<StoryWorldInput, "id">>) => setWorld((w) => ({ ...w, ...patch }));
  const selectedNode = selection?.kind === "node" ? byKey.get(selection.key) : undefined;
  const selectedEdge = selection?.kind === "edge" ? edges.find((e) => e.from === selection.from && e.to === selection.to) : undefined;

  const toImage = (clientX: number, clientY: number) => {
    const r = stage.current!.getBoundingClientRect();
    return {
      x: Math.min(W, Math.max(0, ((clientX - r.left) / r.width) * W)),
      y: Math.min(H, Math.max(0, ((clientY - r.top) / r.height) * H)),
    };
  };

  const nextKey = () => {
    for (let i = nodes.length + 1; ; i++) if (!byKey.has(`p${i}`)) return `p${i}`;
  };

  const updateNode = (key: string, patch: Partial<StoryNodeInput>) => setNodes((list) => list.map((n) => (n.key === key ? { ...n, ...patch } : n)));

  const renameNode = (from: string, to: string) => {
    if (!to || byKey.has(to)) return;
    setNodes((list) => list.map((n) => (n.key === from ? { ...n, key: to } : n)));
    setEdges((list) => list.map((e) => ({ ...e, from: e.from === from ? to : e.from, to: e.to === from ? to : e.to })));
    setSelection({ kind: "node", key: to });
  };

  const removeNode = (key: string) => {
    setNodes((list) => list.filter((n) => n.key !== key));
    setEdges((list) => list.filter((e) => e.from !== key && e.to !== key));
    setSelection(null);
  };

  // Nouveau fond : les points gardent leur place relative sur l'image
  const setBackground = (img: { url: string; width: number; height: number }) => {
    const sx = img.width / W;
    const sy = img.height / H;
    setNodes((list) => list.map((n) => ({ ...n, x: round(n.x * sx), y: round(n.y * sy) })));
    setEdges((list) => list.map((e) => ({ ...e, waypoints: e.waypoints.map(([x, y]) => [round(x * sx), round(y * sy)] as [number, number]) })));
    set({ backgroundUrl: img.url, imageWidth: img.width, imageHeight: img.height });
  };

  const onStageClick = (e: React.MouseEvent) => {
    if (props.readOnly || mode !== "add" || e.target !== e.currentTarget) return;
    const p = toImage(e.clientX, e.clientY);
    const key = nextKey();
    setNodes((list) => [...list, newNode(key, nodes.length === 0 ? "DIALOGUE" : "COMBAT", p.x, p.y)]);
    setSelection({ kind: "node", key });
  };

  const onNodePointerDown = (e: ReactPointerEvent, key: string) => {
    e.stopPropagation();
    if (props.readOnly) return;
    if (mode === "link") {
      if (!linkFrom) return setLinkFrom(key);
      if (linkFrom !== key && !edges.some((x) => x.from === linkFrom && x.to === key)) {
        setEdges((list) => [...list, { from: linkFrom, to: key, waypoints: [] }]);
      }
      setLinkFrom(null);
      return;
    }
    setSelection({ kind: "node", key });
    if (mode === "move") {
      drag.current = { type: "node", key };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toImage(e.clientX, e.clientY);
    if (d.type === "node") updateNode(d.key, { x: round(p.x), y: round(p.y) });
    else
      setEdges((list) =>
        list.map((x) => (x.from === d.from && x.to === d.to ? { ...x, waypoints: x.waypoints.map((w, i) => (i === d.index ? [round(p.x), round(p.y)] : w)) } : x)),
      );
  };

  const save = () =>
    startTransition(async () => {
      setMessage(null);
      const characters = new Set(props.characters.map((c) => c.id));
      // Orateur supprimé du casting : la réplique passe en narration
      const clean = nodes.map((n) => ({
        ...n,
        content: { ...n.content, lines: n.content.lines.map((l) => ({ ...l, speakerId: l.speakerId && characters.has(l.speakerId) ? l.speakerId : null })) },
      }));
      const saved = await saveStoryWorldAction(world).catch(() => UNAVAILABLE);
      if (!saved.ok) return setMessage({ tone: "error", text: errorText(saved.error) });
      const graph = await saveStoryGraphAction({ worldId: world.id, nodes: clean, edges }).catch(() => UNAVAILABLE);
      if (!graph.ok) return setMessage({ tone: "error", text: errorText(graph.error) });
      setMessage({ tone: "ok", text: t("saved") });
      router.refresh();
    });

  const remove = () =>
    startTransition(async () => {
      if (!window.confirm(t("world.deleteConfirm", { name: world.name.fr }))) return;
      const res = await deleteStoryWorldAction({ id: world.id }).catch(() => UNAVAILABLE);
      if (!res.ok) return setMessage({ tone: "error", text: errorText(res.error) });
      router.push("/admin/histoire");
    });

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const rarityOptions = [{ value: "", label: t("none") }, ...props.rarities.map((r) => ({ value: r, label: r }))];

  return (
    <div className="flex flex-col gap-6">
      {/* Réglages du monde */}
      <fieldset disabled={props.readOnly} className="grid min-w-0 gap-4 lacquer rounded-card p-4 lg:grid-cols-2">
        <legend className="px-1 font-title text-lg font-bold">{t("world.section")}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label={t("world.slug")} value={world.slug} onChange={(v) => set({ slug: v })} maxLength={40} />
          <TextField label={t("world.theme")} hint={t("world.themeHint")} value={world.theme} onChange={(v) => set({ theme: v })} maxLength={40} />
          <TextField label={t("world.nameFr")} value={world.name.fr} onChange={(v) => set({ name: { ...world.name, fr: v } })} maxLength={80} />
          <TextField label={t("world.nameEn")} value={world.name.en} onChange={(v) => set({ name: { ...world.name, en: v } })} maxLength={80} />
          <TextArea label={t("world.loreFr")} value={world.lore.fr} onChange={(v) => set({ lore: { ...world.lore, fr: v } })} />
          <TextArea label={t("world.loreEn")} value={world.lore.en} onChange={(v) => set({ lore: { ...world.lore, en: v } })} />
          <NumberField label={t("world.order")} value={world.sortOrder} onChange={(v) => set({ sortOrder: v })} min={0} max={10_000} />
          <div className="flex items-end">
            <Toggle label={t("world.active")} checked={world.active} onChange={(v) => set({ active: v })} />
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <StoryImageDrop kind="background" label={t("world.background")} value={world.backgroundUrl} onUploaded={setBackground} />
          <p className="text-xs text-text-muted">{t("world.backgroundHint", { width: W, height: H })}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:col-span-2">
          <p className="font-bold sm:col-span-2">{t("enemies.section")}</p>
          <UniversePicker label={t("enemies.universes")} options={props.universes} value={world.enemyUniverseIds} onChange={(v) => set({ enemyUniverseIds: v })} />
          <div className="grid content-start gap-3">
            <SelectField label={t("enemies.minRarity")} value={world.enemyMinRarity ?? ""} onChange={(v) => set({ enemyMinRarity: v || null })} options={rarityOptions} />
            <SelectField label={t("enemies.maxRarity")} value={world.enemyMaxRarity ?? ""} onChange={(v) => set({ enemyMaxRarity: v || null })} options={rarityOptions} />
            <OptionalNumberField label={t("enemies.mistake")} hint={t("enemies.mistakeHint")} value={world.botMistakePct} onChange={(v) => set({ botMistakePct: v })} min={0} max={100} placeholder={t("default")} />
          </div>
        </div>
        <div className="lg:col-span-2">
          <RewardFields title={t("reward.world")} value={world} onChange={(patch) => set(patch)} boosters={props.boosters} lots={props.lots} />
        </div>
      </fieldset>

      {/* Carte */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-title text-xl font-bold">{t("map.title", { nodes: nodes.length, edges: edges.length })}</h3>
          {!props.readOnly && (
            <div role="radiogroup" aria-label={t("map.modes")} className="flex gap-1">
              {(["move", "add", "link"] as const).map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={mode === m ? "primary" : "secondary"}
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => {
                    setMode(m);
                    setLinkFrom(null);
                  }}
                >
                  {t(`map.mode.${m}`)}
                </Button>
              ))}
            </div>
          )}
        </div>
        <p className="text-xs text-text-muted">{linkFrom ? t("map.linkTo", { from: linkFrom }) : t(`map.help.${mode}`)}</p>
        {props.completions > 0 && <p className="text-xs text-shu">{t("map.completions", { count: props.completions })}</p>}

        <div className="overflow-x-auto rounded-card border border-border bg-sumi">
          <div
            ref={stage}
            className={`relative w-full min-w-[48rem] touch-none select-none ${mode === "add" ? "cursor-crosshair" : ""}`}
            style={{ aspectRatio: `${W} / ${H}` }}
            onClick={onStageClick}
            onPointerMove={onPointerMove}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {world.backgroundUrl ? (
              <Image src={world.backgroundUrl} alt="" fill sizes="1200px" className="pointer-events-none object-cover" />
            ) : (
              <p className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-washi-paper/70">{t("map.noBackground")}</p>
            )}
            <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 size-full overflow-visible">
              {edges.map((e) => {
                const from = byKey.get(e.from);
                const to = byKey.get(e.to);
                if (!from || !to) return null;
                const d = edgePath(edgeSamples(from, to, e.waypoints));
                const active = selection?.kind === "edge" && selection.from === e.from && selection.to === e.to;
                return (
                  <g key={`${e.from}>${e.to}`}>
                    <path d={d} fill="none" stroke="rgb(15 16 25 / 0.55)" strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    <path
                      d={d}
                      fill="none"
                      stroke={active ? "var(--color-kin)" : "rgb(243 236 223 / 0.85)"}
                      strokeWidth={active ? 3 : 2}
                      strokeDasharray={active ? undefined : "6 5"}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Zone de clic large et invisible pour choisir le tracé */}
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="18"
                      vectorEffect="non-scaling-stroke"
                      className="pointer-events-auto cursor-pointer"
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        if (mode === "move") setSelection({ kind: "edge", from: e.from, to: e.to });
                      }}
                    />
                  </g>
                );
              })}
            </svg>
            {/* Points de courbe du tracé choisi */}
            {selectedEdge?.waypoints.map(([x, y], i) => (
              <button
                key={i}
                type="button"
                aria-label={t("map.waypoint", { index: i + 1 })}
                className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-kin bg-sumi"
                style={{ left: pct(x, W), top: pct(y, H) }}
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  if (props.readOnly || mode !== "move") return;
                  drag.current = { type: "waypoint", from: selectedEdge.from, to: selectedEdge.to, index: i };
                  (ev.target as Element).setPointerCapture?.(ev.pointerId);
                }}
              />
            ))}
            {nodes.map((n) => {
              const active = selection?.kind === "node" && selection.key === n.key;
              return (
                <button
                  key={n.key}
                  type="button"
                  aria-label={`${n.title.fr} (${n.key})`}
                  aria-pressed={active}
                  onPointerDown={(e) => onNodePointerDown(e, n.key)}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center"
                  style={{ left: pct(n.x, W), top: pct(n.y, H), scale: 0.7 + 0.3 * n.depth }}
                >
                  <span
                    lang="ja"
                    className={`flex size-10 items-center justify-center rounded-full border-2 font-seal text-lg shadow-raised ${
                      active || linkFrom === n.key ? "border-kin bg-kin text-sumi" : "border-washi-paper bg-sumi/85 text-washi-paper"
                    }`}
                  >
                    {STORY_NODE_KANJI[n.kind]}
                  </span>
                  <span className="mt-0.5 rounded-pill bg-sumi/80 px-1.5 text-[10px] font-bold text-washi-paper">{n.key}</span>
                </button>
              );
            })}
          </div>
        </div>

        {selectedEdge && (
          <div className="flex flex-wrap items-center gap-2 lacquer rounded-card p-3 text-sm">
            <span className="font-bold">{t("map.edge", { from: selectedEdge.from, to: selectedEdge.to })}</span>
            {!props.readOnly && (
              <>
                <Button
                  size="sm"
                  disabled={selectedEdge.waypoints.length >= 8}
                  onClick={() => {
                    const a = byKey.get(selectedEdge.from)!;
                    const b = byKey.get(selectedEdge.to)!;
                    const last = selectedEdge.waypoints.at(-1) ?? [a.x, a.y];
                    const mid: [number, number] = [round((last[0] + b.x) / 2), round((last[1] + b.y) / 2)];
                    setEdges((list) => list.map((x) => (x === selectedEdge ? { ...x, waypoints: [...x.waypoints, mid] } : x)));
                  }}
                >
                  {t("map.addWaypoint")}
                </Button>
                <Button
                  size="sm"
                  disabled={selectedEdge.waypoints.length === 0}
                  onClick={() => setEdges((list) => list.map((x) => (x === selectedEdge ? { ...x, waypoints: x.waypoints.slice(0, -1) } : x)))}
                >
                  {t("map.removeWaypoint")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setEdges((list) => list.filter((x) => x !== selectedEdge));
                    setSelection(null);
                  }}
                >
                  {t("map.deleteEdge")}
                </Button>
              </>
            )}
          </div>
        )}

        {selectedNode && (
          <NodePanel
            key={selectedNode.key}
            node={selectedNode}
            readOnly={props.readOnly}
            rarityOptions={rarityOptions}
            universes={props.universes}
            boosters={props.boosters}
            lots={props.lots}
            characters={props.characters}
            onChange={(patch) => updateNode(selectedNode.key, patch)}
            onRename={(key) => renameNode(selectedNode.key, key)}
            onDelete={() => removeNode(selectedNode.key)}
          />
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bg px-4 py-3">
        <div className="flex flex-wrap gap-2">
          <Link href={`/histoire/${props.world.slug}`} prefetch={false} className="inline-flex min-h-11 items-center text-sm text-link underline">
            {t("preview")}
          </Link>
          {!props.readOnly && (
            <Button type="button" disabled={pending} onClick={remove}>
              {t("world.delete")}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-3">
          {message && <FormMessage message={message} />}
          {!props.readOnly && (
            <Button type="button" variant="primary" disabled={pending} onClick={save}>
              {pending ? t("saving") : t("save")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function TextArea({ label, value, onChange, rows = 3, max = 600 }: { label: string; value: string; onChange: (v: string) => void; rows?: number; max?: number }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <textarea value={value} maxLength={max} rows={rows} onChange={(e) => onChange(e.target.value)} className={`${inputClass} min-h-20 resize-y py-2`} />
    </label>
  );
}

/** Univers d'où viennent les ennemis : filtre + cases à cocher (aucun = tous). */
function UniversePicker({ label, options, value, onChange }: { label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  const t = useTranslations("admin.story.enemies");
  const [filter, setFilter] = useState("");
  const shown = options.filter((o) => value.includes(o.id) || o.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm">
        {label} <span className="text-xs text-text-muted">{value.length === 0 ? t("allUniverses") : t("selected", { count: value.length })}</span>
      </legend>
      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("filter")} aria-label={t("filter")} className={inputClass} />
      <ul className="flex max-h-48 flex-col overflow-y-auto rounded-control border border-border bg-surface p-1">
        {shown.slice(0, 200).map((o) => (
          <li key={o.id}>
            <label className="flex min-h-9 items-center gap-2 px-2 text-sm">
              <input
                type="checkbox"
                className="choice"
                checked={value.includes(o.id)}
                onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))}
              />
              {o.name}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

type RewardValue = { rewardZeni: number; rewardBoosterTypeId: string | null; rewardBoosters: number; rewardLotId: string | null };

function RewardFields({ title, value, onChange, boosters, lots }: { title: string; value: RewardValue; onChange: (p: Partial<RewardValue>) => void; boosters: Option[]; lots: Option[] }) {
  const t = useTranslations("admin.story.reward");
  return (
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <legend className="mb-1 font-bold">{title}</legend>
      <NumberField label={t("zeni")} value={value.rewardZeni} onChange={(v) => onChange({ rewardZeni: v })} min={0} max={1_000_000} />
      <SelectField
        label={t("boosterType")}
        value={value.rewardBoosterTypeId ?? ""}
        onChange={(v) => onChange({ rewardBoosterTypeId: v || null, rewardBoosters: v ? Math.max(1, value.rewardBoosters) : 0 })}
        options={[{ value: "", label: t("noBooster") }, ...boosters.map((b) => ({ value: b.id, label: b.name }))]}
      />
      <NumberField label={t("boosters")} value={value.rewardBoosters} onChange={(v) => onChange({ rewardBoosters: v })} min={value.rewardBoosterTypeId ? 1 : 0} max={value.rewardBoosterTypeId ? 100 : 0} />
      <SelectField
        label={t("lot")}
        value={value.rewardLotId ?? ""}
        onChange={(v) => onChange({ rewardLotId: v || null })}
        options={[{ value: "", label: t("noLot") }, ...lots.map((l) => ({ value: l.id, label: l.name }))]}
      />
    </fieldset>
  );
}

/** Fiche du point choisi : type, titre, profondeur, contenu, ennemis et récompense. */
function NodePanel({
  node,
  readOnly,
  rarityOptions,
  universes,
  boosters,
  lots,
  characters,
  onChange,
  onRename,
  onDelete,
}: {
  node: StoryNodeInput;
  readOnly: boolean;
  rarityOptions: { value: string; label: string }[];
  universes: Option[];
  boosters: Option[];
  lots: Option[];
  characters: Option[];
  onChange: (patch: Partial<StoryNodeInput>) => void;
  onRename: (key: string) => void;
  onDelete: () => void;
}) {
  const t = useTranslations("admin.story");
  const tKind = useTranslations("story.kinds");
  const [key, setKey] = useState(node.key);
  const [bossText, setBossText] = useState(node.bossCardIds.join(", "));
  const setContent = (content: StoryContent) => onChange({ content });
  const fight = isFightKind(node.kind);
  return (
    <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4 lacquer rounded-card p-4">
      <legend className="px-1 font-title text-lg font-bold">{t("node.section", { key: node.key })}</legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField label={t("node.key")} hint={t("node.keyHint")} value={key} onChange={setKey} maxLength={24} />
        <div className="flex items-end">
          <Button size="sm" disabled={key === node.key || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)} onClick={() => onRename(key)}>
            {t("node.rename")}
          </Button>
        </div>
        <SelectField label={t("node.kind")} value={node.kind} onChange={(kind) => onChange({ kind })} options={STORY_NODE_KINDS.map((k) => ({ value: k, label: `${STORY_NODE_KANJI[k]} ${tKind(k)}` }))} />
        <label className="flex flex-col gap-1 text-sm">
          {t("node.depth", { value: node.depth })}
          <input type="range" min={0.3} max={1} step={0.05} value={node.depth} onChange={(e) => onChange({ depth: e.target.valueAsNumber })} className="min-h-11" />
        </label>
        <TextField label={t("node.titleFr")} value={node.title.fr} onChange={(v) => onChange({ title: { ...node.title, fr: v } })} maxLength={80} />
        <TextField label={t("node.titleEn")} value={node.title.en} onChange={(v) => onChange({ title: { ...node.title, en: v } })} maxLength={80} />
        <div className="flex items-end sm:col-span-2">
          <Toggle label={t("node.exclusive")} checked={node.exclusive} onChange={(v) => onChange({ exclusive: v })} />
        </div>
      </div>

      {node.kind === "DIALOGUE" && (
        <div className="flex flex-col gap-3">
          <p className="font-bold">{t("node.lines")}</p>
          {node.content.lines.map((line, i) => (
            <div key={i} className="grid gap-3 rounded-card border border-border p-3 md:grid-cols-[12rem_1fr_1fr_auto]">
              <SelectField
                label={t("node.speaker")}
                value={line.speakerId ?? ""}
                onChange={(v) => setContent({ ...node.content, lines: node.content.lines.map((l, j) => (j === i ? { ...l, speakerId: v || null } : l)) })}
                options={[{ value: "", label: t("node.narrator") }, ...characters.map((c) => ({ value: c.id, label: c.name }))]}
              />
              <TextArea label={t("node.textFr")} value={line.text.fr} onChange={(v) => setContent({ ...node.content, lines: node.content.lines.map((l, j) => (j === i ? { ...l, text: { ...l.text, fr: v } } : l)) })} />
              <TextArea label={t("node.textEn")} value={line.text.en} onChange={(v) => setContent({ ...node.content, lines: node.content.lines.map((l, j) => (j === i ? { ...l, text: { ...l.text, en: v } } : l)) })} />
              <div className="flex flex-col gap-2">
                <StoryImageDrop
                  compact
                  label={t("node.image")}
                  value={line.imageUrl}
                  onUploaded={(img) => setContent({ ...node.content, lines: node.content.lines.map((l, j) => (j === i ? { ...l, imageUrl: img.url } : l)) })}
                  onClear={() => setContent({ ...node.content, lines: node.content.lines.map((l, j) => (j === i ? { ...l, imageUrl: null } : l)) })}
                />
                <Button size="sm" onClick={() => setContent({ ...node.content, lines: node.content.lines.filter((_, j) => j !== i) })}>
                  {t("node.removeLine")}
                </Button>
              </div>
            </div>
          ))}
          <Button
            size="sm"
            className="self-start"
            disabled={node.content.lines.length >= 60}
            onClick={() => setContent({ ...node.content, lines: [...node.content.lines, { speakerId: null, text: { fr: "", en: "" }, imageUrl: null }] })}
          >
            {t("node.addLine")}
          </Button>
        </div>
      )}

      {node.kind === "CINEMATIC" && (
        <div className="flex flex-col gap-3">
          <p className="font-bold">{t("node.shots")}</p>
          {node.content.shots.map((shot, i) => (
            <div key={i} className="grid gap-3 rounded-card border border-border p-3 md:grid-cols-[14rem_1fr_1fr_auto]">
              <StoryImageDrop
                label={t("node.image")}
                value={shot.imageUrl}
                onUploaded={(img) => setContent({ ...node.content, shots: node.content.shots.map((s, j) => (j === i ? { ...s, imageUrl: img.url } : s)) })}
                onClear={() => setContent({ ...node.content, shots: node.content.shots.map((s, j) => (j === i ? { ...s, imageUrl: null } : s)) })}
              />
              <TextArea label={t("node.textFr")} value={shot.text.fr} onChange={(v) => setContent({ ...node.content, shots: node.content.shots.map((s, j) => (j === i ? { ...s, text: { ...s.text, fr: v } } : s)) })} />
              <TextArea label={t("node.textEn")} value={shot.text.en} onChange={(v) => setContent({ ...node.content, shots: node.content.shots.map((s, j) => (j === i ? { ...s, text: { ...s.text, en: v } } : s)) })} />
              <Button size="sm" className="self-start" onClick={() => setContent({ ...node.content, shots: node.content.shots.filter((_, j) => j !== i) })}>
                {t("node.removeShot")}
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            className="self-start"
            disabled={node.content.shots.length >= 30}
            onClick={() => setContent({ ...node.content, shots: [...node.content.shots, { imageUrl: null, text: { fr: "", en: "" } }] })}
          >
            {t("node.addShot")}
          </Button>
        </div>
      )}

      {fight && (
        <div className="grid gap-3 sm:grid-cols-2">
          <p className="font-bold sm:col-span-2">{t("enemies.nodeSection")}</p>
          <UniversePicker label={t("enemies.nodeUniverses")} options={universes} value={node.enemyUniverseIds} onChange={(v) => onChange({ enemyUniverseIds: v })} />
          <div className="grid content-start gap-3">
            <SelectField label={t("enemies.maxRarity")} value={node.enemyMaxRarity ?? ""} onChange={(v) => onChange({ enemyMaxRarity: v || null })} options={rarityOptions} />
            {node.kind === "BOSS" && (
              <TextField
                label={t("enemies.bossCards")}
                hint={t("enemies.bossCardsHint")}
                value={bossText}
                onChange={(v) => {
                  setBossText(v);
                  onChange({
                    bossCardIds: v
                      .split(/[\s,]+/)
                      .filter(Boolean)
                      .slice(0, 3),
                  });
                }}
                maxLength={140}
              />
            )}
          </div>
        </div>
      )}

      <RewardFields title={t("reward.node")} value={node} onChange={onChange} boosters={boosters} lots={lots} />

      <Button size="sm" className="self-start" onClick={onDelete}>
        {t("node.delete")}
      </Button>
    </fieldset>
  );
}
