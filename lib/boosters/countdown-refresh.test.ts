import { describe, expect, it } from "vitest";
import { COUNTDOWN_MAX_REFRESHES, COUNTDOWN_RETRY_MS, STALE_VIEW_MS, countdownRefreshDue, deadlineRetryDelay, viewStaleOnReturn } from "./countdown-refresh";

// Compte à rebours arrivé à zéro : un seul rendu serveur par échéance, puis des essais espacés, trois au plus.

const now = 1_000_000;

describe("rafraîchissement d'un compte à rebours à zéro", () => {
  it("rafraîchit tout de suite la première fois, onglet visible", () => {
    expect(countdownRefreshDue(undefined, now, true)).toBe(true);
  });

  it("attend le retour d'un onglet caché", () => {
    expect(countdownRefreshDue(undefined, now, false)).toBe(false);
    expect(countdownRefreshDue({ at: now - COUNTDOWN_RETRY_MS, count: 1 }, now, false)).toBe(false);
  });

  it("ne redemande pas la même échéance avant 15 s (plusieurs comptes à rebours sur la page)", () => {
    expect(countdownRefreshDue({ at: now - 1000, count: 1 }, now, true)).toBe(false);
    expect(countdownRefreshDue({ at: now - COUNTDOWN_RETRY_MS + 1, count: 1 }, now, true)).toBe(false);
    expect(countdownRefreshDue({ at: now - COUNTDOWN_RETRY_MS, count: 1 }, now, true)).toBe(true);
  });

  it("abandonne après trois essais (le serveur renvoie toujours la même échéance)", () => {
    expect(countdownRefreshDue({ at: now - 60_000, count: COUNTDOWN_MAX_REFRESHES - 1 }, now, true)).toBe(true);
    expect(countdownRefreshDue({ at: now - 60_000, count: COUNTDOWN_MAX_REFRESHES }, now, true)).toBe(false);
  });
});

describe("écran qui attend une échéance côté serveur", () => {
  it("réessaie vite, puis une fois par minute sans jamais s'arrêter", () => {
    expect([0, 1, 2, 3, 4, 5, 40].map(deadlineRetryDelay)).toEqual([1_500, 5_000, 15_000, 30_000, 60_000, 60_000, 60_000]);
    expect(deadlineRetryDelay(-3)).toBe(1_500);
    expect(deadlineRetryDelay(1.7)).toBe(5_000);
  });

  it("redemande la page au retour sur l'onglet si le rendu a 30 s ou plus", () => {
    expect(viewStaleOnReturn(now, now + STALE_VIEW_MS - 1)).toBe(false);
    expect(viewStaleOnReturn(now, now + STALE_VIEW_MS)).toBe(true);
    expect(viewStaleOnReturn(now, now + 3_600_000)).toBe(true);
  });
});
