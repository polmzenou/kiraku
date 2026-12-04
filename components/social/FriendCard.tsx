"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import type { PlayerDecor } from "@/lib/profile/decor";
import { displayName } from "@/lib/username";
import { blockUserAction, removeFriendAction, type SocialActionError } from "@/server/actions/social";
import { openChat, useChatState } from "../chat/chat-store";
import { Button, buttonClasses } from "../ui/Button";
import { iconButtonClasses } from "../ui/IconButton";
import { Sheet } from "../ui/Sheet";
import { PlayerAvatar } from "./PlayerAvatar";
import { PlayerName } from "./PlayerName";

export type FriendCardView = {
  username: string;
  image: string | null;
  isGuest: boolean;
  decor?: PlayerDecor;
  online: boolean;
  /** « En ligne », « Vu il y a 6 min »… ; null : rien à dire (jamais vu, présence cachée). */
  status: string | null;
};

/** Bulle de discussion, au trait comme celle du chat. */
function MessageIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 12.5c0 3.9-3.6 7-8 7-1.2 0-2.3-.2-3.3-.6L4 20l1.2-3.5C4.4 15.3 4 13.9 4 12.5c0-3.9 3.6-7 8-7s8 3.1 8 7Z" />
    </svg>
  );
}

/**
 * Carte d'un ami de /amis. Sur mobile, une ligne compacte (avatar, pseudo, statut, message en icône, « … ») ; à partir de
 * md, une carte de la grille avec « Message », « Collection » et « … ». Le menu « … » mène au profil et à la collection,
 * et permet de retirer ou bloquer l'ami (avec confirmation) ; la carte se replie dès que le serveur accepte.
 */
export function FriendCard({ friend, extra }: { friend: FriendCardView; extra?: ReactNode }) {
  const t = useTranslations("friends");
  const tAccount = useTranslations("account");
  const chat = useChatState();
  const name = displayName(friend.username, friend.isGuest, (code) => tAccount("guestName", { code }));
  const profile = `/u/${friend.username}`;
  const collection = `/u/${friend.username}/collection`;
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<"remove" | "block" | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (kind: "remove" | "block") => {
    setMenu(false);
    setConfirm(null);
    setError(null);
    setGone(kind === "block" ? t("blocked", { name }) : t("removed", { name }));
    startTransition(async () => {
      let res: { ok: true } | { ok: false; error: SocialActionError };
      try {
        res = kind === "block" ? await blockUserAction({ username: friend.username }) : await removeFriendAction({ username: friend.username });
      } catch {
        res = { ok: false, error: "UNAVAILABLE" };
      }
      if (!res.ok) {
        setGone(null);
        setError(t(`errors.${res.error}`));
      }
    });
  };

  if (gone) {
    return (
      <li role="status" className="flex min-h-16 items-center rounded-card border border-dashed border-border px-4 text-sm text-text-muted">
        {gone}
      </li>
    );
  }

  return (
    <li className="lacquer flex min-w-0 flex-col gap-3 rounded-card p-2.5 transition-colors hover:border-text-muted/40 md:p-3">
      <div className="flex min-w-0 items-center gap-3">
        <Link href={profile} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-control">
          <PlayerAvatar username={friend.username} image={friend.image} size={48} frame={friend.decor?.frame} prestige={friend.decor?.prestige} online={friend.online} />
          <span className="flex min-w-0 flex-col">
            <PlayerName name={name} color={friend.decor?.nameColor} className="truncate font-bold" />
            {friend.status && <span className={`truncate text-xs ${friend.online ? "font-bold text-hisui" : "text-text-muted"}`}>{friend.status}</span>}
          </span>
        </Link>
        {/* Mobile : message en icône et « … » sur la même ligne */}
        <div className="flex shrink-0 items-center gap-2 md:hidden">
          {chat.available && (
            <button
              type="button"
              onClick={() => openChat(friend.username)}
              aria-label={t("messageTo", { name })}
              className="inline-flex size-11 items-center justify-center rounded-control bg-washi-paper text-sumi shadow-sheen transition-transform active:scale-[.94] motion-reduce:transition-none"
            >
              <MessageIcon />
            </button>
          )}
          <MoreButton name={name} onClick={() => setMenu(true)} />
        </div>
      </div>

      {extra && <div className="flex flex-wrap justify-end gap-2">{extra}</div>}

      {/* md et plus : les trois actions sous l'identité, à droite */}
      <div className="hidden items-center justify-end gap-2 md:flex">
        {chat.available && (
          <button
            type="button"
            onClick={() => openChat(friend.username)}
            aria-label={t("messageTo", { name })}
            className="inline-flex min-h-11 items-center gap-2 rounded-control bg-washi-paper px-4 text-sm font-bold text-sumi shadow-sheen transition-transform active:scale-[.97] motion-reduce:transition-none"
          >
            <MessageIcon />
            {t("message")}
          </button>
        )}
        <Link href={collection} aria-label={t("collectionOf", { name })} className={buttonClasses("secondary", "rounded-control")}>
          {t("collection")}
        </Link>
        <MoreButton name={name} onClick={() => setMenu(true)} />
      </div>

      {error && (
        <p role="alert" className="text-xs text-shu">
          {error}
        </p>
      )}

      <Sheet
        open={menu}
        onClose={() => {
          setMenu(false);
          setConfirm(null);
        }}
        title={name}
      >
        {confirm ? (
          <div className="flex flex-col gap-3">
            <p>{t(confirm === "block" ? "blockConfirm" : "removeConfirm", { name })}</p>
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" onClick={() => setConfirm(null)}>
                {t("back")}
              </Button>
              <Button type="button" variant="primary" disabled={pending} onClick={() => run(confirm)}>
                {t(confirm === "block" ? "block" : "remove")}
              </Button>
            </div>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            <li>
              <Link href={profile} className={buttonClasses("secondary", "w-full")}>
                {t("viewProfile")}
              </Link>
            </li>
            <li>
              <Link href={collection} className={buttonClasses("secondary", "w-full")}>
                {t("collectionOf", { name })}
              </Link>
            </li>
            <li>
              <Button type="button" className="w-full" onClick={() => setConfirm("remove")}>
                {t("remove")}
              </Button>
            </li>
            <li>
              <Button type="button" variant="danger" className="w-full" onClick={() => setConfirm("block")}>
                {t("block")}
              </Button>
              <p className="mt-1 text-xs text-text-muted">{t("blockHint")}</p>
            </li>
          </ul>
        )}
      </Sheet>
    </li>
  );
}

function MoreButton({ name, onClick }: { name: string; onClick: () => void }) {
  const t = useTranslations("friends");
  return (
    <button type="button" onClick={onClick} aria-label={t("more", { name })} aria-haspopup="dialog" className={iconButtonClasses("plain", "border border-border")}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
        <circle cx="6" cy="12" r="1.6" />
        <circle cx="12" cy="12" r="1.6" />
        <circle cx="18" cy="12" r="1.6" />
      </svg>
    </button>
  );
}
