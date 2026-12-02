"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { CARD_IMAGE_TYPES } from "@/lib/catalog/media";
import { Button } from "../../ui/Button";

export type UploadedImage = { url: string; width: number; height: number };

/**
 * Dépôt d'une image du mode histoire (glisser-déposer ou choix du fichier) : envoyée tout de suite au stockage
 * (story/, WebP), l'URL et la taille finale reviennent au formulaire. `kind=background` garde plus de définition.
 */
export function StoryImageDrop({
  value,
  onUploaded,
  onClear,
  kind = "image",
  label,
  compact = false,
}: {
  value: string | null;
  onUploaded: (image: UploadedImage) => void;
  onClear?: () => void;
  kind?: "background" | "image";
  label: string;
  compact?: boolean;
}) {
  const t = useTranslations("admin.story.upload");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const send = async (file: File | undefined) => {
    if (!file) return;
    if (!CARD_IMAGE_TYPES.includes(file.type)) return setError(t("errors.IMAGE_INVALID"));
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch(`/api/admin/histoire/upload?kind=${kind}`, { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as Partial<UploadedImage> & { error?: string };
      if (!res.ok || !data.url || !data.width || !data.height) {
        const key = `errors.${data.error ?? "UPLOAD_FAILED"}` as "errors.UPLOAD_FAILED";
        setError(t.has(key) ? t(key) : t("errors.UPLOAD_FAILED"));
        return;
      }
      onUploaded({ url: data.url, width: data.width, height: data.height });
    } catch {
      setError(t("errors.UPLOAD_FAILED"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm">{label}</span>
      <div
        className={`flex flex-col items-center justify-center gap-2 rounded-control border-2 border-dashed p-3 text-center transition-colors ${
          over ? "border-kin bg-kin/10" : "border-border bg-surface-2"
        } ${compact ? "min-h-20" : "min-h-32"}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void send(e.dataTransfer.files[0]);
        }}
      >
        {value && (
          <span className={`relative overflow-hidden rounded-control border border-border ${compact ? "size-14" : "aspect-video w-full max-w-xs"}`}>
            <Image src={value} alt="" fill sizes="320px" className="object-cover" />
          </span>
        )}
        <span className="text-xs text-text-muted">{busy ? t("uploading") : t("drop")}</span>
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            {t("choose")}
          </Button>
          {value && onClear && (
            <Button type="button" size="sm" disabled={busy} onClick={onClear}>
              {t("clear")}
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={CARD_IMAGE_TYPES.join(",")}
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            void send(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-shu">
          {error}
        </p>
      )}
    </div>
  );
}
