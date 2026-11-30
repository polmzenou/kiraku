"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { OrnamentsSetting, OrnamentStyle } from "@/lib/showcase/free/ornaments";
import { paletteOf } from "@/lib/showcase/free/palette";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { KanjiGrid, SealShapePicker } from "./OrnamentsPanel";
import { OrnamentSample } from "./OrnamentSample";
import { styleNameKey } from "./ornament-keys";

/** Sceau posé : changer sa forme et son kanji (aperçu, appliqué en un seul pas). */
export function SealSheet({
  setting,
  style: initialStyle,
  kanji: initialKanji,
  decor,
  onClose,
  onSubmit,
}: {
  setting: OrnamentsSetting;
  style: OrnamentStyle;
  kanji: string;
  decor: boolean;
  onClose: () => void;
  onSubmit: (style: OrnamentStyle, kanji: string) => void;
}) {
  const t = useTranslations("showcase.composer.ornaments");
  const [style, setStyle] = useState(initialStyle);
  const [kanji, setKanji] = useState(initialKanji);
  return (
    <Sheet open onClose={onClose} title={t("seal.edit")} wide>
      <div className="vc-text-preview" data-decor={decor ? "" : undefined}>
        <OrnamentSample style={style} text={kanji} ratio={3.4} fill={0.24} decor={decor} />
      </div>
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-bold">{t("seal.shape")}</h3>
        <SealShapePicker setting={setting} value={style.id} kanji={kanji} onChange={setStyle} />
      </section>
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-bold">{t("seal.kanji")}</h3>
        <KanjiGrid value={kanji} label={(k, meaning) => t("seal.choose", { kanji: k, meaning })} onPick={setKanji} />
      </section>
      <div className="sticky bottom-0 grid grid-cols-2 gap-2 bg-bg py-2">
        <Button type="button" onClick={onClose}>
          {t("cancel")}
        </Button>
        <Button type="button" variant="primary" onClick={() => onSubmit(style, kanji)}>
          {t("apply")}
        </Button>
      </div>
    </Sheet>
  );
}

/** Ruban posé : changer son motif (un appui l'applique). */
export function WashiSheet({
  setting,
  value,
  decor,
  onClose,
  onSubmit,
}: {
  setting: OrnamentsSetting;
  value: string;
  decor: boolean;
  onClose: () => void;
  onSubmit: (style: OrnamentStyle) => void;
}) {
  const t = useTranslations("showcase.composer.ornaments");
  return (
    <Sheet open onClose={onClose} title={t("washi.edit")} wide>
      <div role="radiogroup" aria-label={t("washi.edit")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {paletteOf("WASHI", setting).map(({ style, available }) => (
          <button
            key={style.id}
            type="button"
            role="radio"
            aria-checked={value === style.id}
            disabled={!available}
            onClick={() => onSubmit(style)}
            className="vc-orn-tile"
          >
            <OrnamentSample style={style} ratio={3.2} fill={0.86} decor={decor} />
            <span className="text-xs font-bold">{t(styleNameKey(style.id))}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
