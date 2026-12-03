import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { PrestigeCardStates } from "@/server/prestige/prestige-core";

/**
 * « Tes cartes Prestige » sur /prestige : actives sur les places réglées, dormantes, libérées et sceaux de libération
 * disponibles, avec le lien vers les dormantes de la collection.
 */
export function PrestigeCards({ cards, seals, slots }: { cards: PrestigeCardStates; seals: number; slots: number }) {
  const t = useTranslations("prestige.cards");
  const format = useFormatter();
  const facts = [
    { key: "active", value: t("activeValue", { count: cards.active, slots }) },
    { key: "dormant", value: format.number(cards.dormant) },
    { key: "released", value: format.number(cards.released) },
    { key: "seals", value: format.number(seals) },
  ] as const;
  return (
    <section aria-labelledby="prestige-cards" className="flex flex-col gap-3">
      <h2 id="prestige-cards" className="font-title text-lg font-extrabold">
        {t("title")}
      </h2>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.key} className="flex flex-col gap-0.5 lacquer rounded-card p-3">
            <dt className="text-xs text-text-muted">{t(f.key)}</dt>
            <dd className="text-lg font-bold tabular-nums">{f.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-text-muted">{t("intro")}</p>
      {cards.dormant > 0 && (
        <Link href="/collection?special=dormant" className="inline-flex min-h-11 items-center self-start font-bold text-ai underline-offset-4 hover:underline">
          {t("seeDormant")}
        </Link>
      )}
    </section>
  );
}
