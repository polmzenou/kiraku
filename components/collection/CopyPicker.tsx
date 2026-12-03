"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState, type ReactNode } from "react";
import { isEngraved, isPrestigeCopy, isTradableCopy } from "@/lib/collection/copies";
import { copiesOfCardAction, type CardCopies } from "@/server/actions/collection";
import { CopyStateLabel } from "../prestige/CopyStateLabel";

/**
 * Exemplaire d'une carte qui part (vente, cadeau, annonce, offre, échange, mise). Tant que le joueur n'a que des
 * exemplaires ordinaires, rien ne s'affiche : le serveur en choisit un. S'il a des exemplaires spéciaux (héritiers
 * ou gravés), il choisit lequel part ; le serveur ne prend jamais une pièce spéciale tout seul (CHOOSE_COPY).
 * Une carte Prestige dormante est montrée grisée, sans pouvoir être choisie (le serveur la refuse : DORMANT).
 * `value` : l'exemplaire désigné, ou null pour « un exemplaire ordinaire ». `special` : ce que la liste de la
 * collection sait déjà (hasSpecialCopy) ; faux, rien n'est demandé au serveur.
 */
export function CopyPicker({ cardId, value, onChange, special }: { cardId: string; value: string | null; onChange: (userCardId: string | null) => void; special?: boolean }) {
  // Exemplaires lus, avec la carte à laquelle ils appartiennent : au changement de carte, l'ancienne liste ne s'affiche plus
  const [loaded, setLoaded] = useState<{ cardId: string; copies: CardCopies } | null>(null);
  const copies = loaded?.cardId === cardId ? loaded.copies : null;
  const name = useId();

  useEffect(() => {
    if (special === false) return;
    let live = true;
    copiesOfCardAction({ cardId })
      .then((res) => {
        if (!live || !res.ok) return;
        setLoaded({ cardId, copies: res.copies });
        // Sans exemplaire ordinaire, on ne présélectionne rien : le joueur choisit la pièce qui part (jamais une dormante)
        if (res.copies.ordinary === 0 && res.copies.special.length > 0) onChange(null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // onChange vient du parent, souvent recréé à chaque rendu : on ne relit qu'au changement de carte
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, special]);

  if (special === false || !copies || copies.special.length === 0) return null;
  return <CopyChoices copies={copies} value={value} onChange={onChange} name={name} />;
}

/**
 * Les choix du sélecteur, une fois les exemplaires lus : l'ordinaire (s'il y en a), puis chaque pièce spéciale avec
 * son état ; une dormante est grisée et désactivée. Sous la pièce choisie, ce qui part avec elle.
 */
export function CopyChoices({ copies, value, onChange, name }: { copies: CardCopies; value: string | null; onChange: (userCardId: string | null) => void; name: string }) {
  const t = useTranslations("collection.copyPicker");
  const chosen = value === null ? null : (copies.special.find((c) => c.userCardId === value) ?? null);
  const anyTradable = copies.ordinary > 0 || copies.special.some(isTradableCopy);
  const option = (id: string | null, label: string, extra?: { hint?: string; state?: ReactNode; off?: boolean }) => (
    <label
      key={id ?? "ordinary"}
      className={`flex min-h-11 items-center gap-3 rounded-control border border-border px-3 py-2 text-sm has-checked:border-kin ${extra?.off ? "bg-surface text-text-muted" : ""}`}
    >
      <input type="radio" name={name} className="size-4 accent-kin disabled:opacity-50" checked={value === id} disabled={extra?.off} onChange={() => onChange(id)} />
      <span className="min-w-0 flex-1">{label}</span>
      {extra?.hint && <span className="text-xs font-bold text-kin">{extra.hint}</span>}
      {extra?.state}
    </label>
  );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-bold">{t("title")}</legend>
      {copies.ordinary > 0 && option(null, t("ordinary", { count: copies.ordinary }))}
      {copies.special.map((c) =>
        option(
          c.userCardId,
          isEngraved(c)
            ? c.size != null
              ? t("engravedOf", { seal: c.seal ?? "", serial: c.serial, size: c.size })
              : t("engraved", { serial: c.serial })
            : t("heir", { level: c.heritage }),
          {
            hint: isEngraved(c) && c.heritage > 0 ? t("heirToo", { level: c.heritage }) : undefined,
            state: <CopyStateLabel copy={{ heritage: c.heritage, printing: c.printing ?? null, tradeState: c.tradeState }} />,
            off: !isTradableCopy(c),
          },
        ),
      )}
      {chosen && <p className="text-xs text-shu">{t("warning")}</p>}
      {chosen && isPrestigeCopy({ heritage: chosen.heritage, printing: chosen.printing ?? null }) && (
        <p className="text-xs text-text-muted">{t("arrivesDormant")}</p>
      )}
      {value === null && copies.ordinary === 0 && <p className="text-xs text-text-muted">{t(anyTradable ? "choose" : "onlyDormant")}</p>}
    </fieldset>
  );
}
