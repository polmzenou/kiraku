import type { SettingKey } from "./defaults";
import { settingsSchemaFor, type SettingsOf } from "./form";

// Réglages de /admin/general : ceux qui n'appartiennent à aucun module (départ, fuseau, décor de saison, invités et leur durée de conservation,
// droits RGPD du joueur, détection des multi-comptes). La version exigée des CGU se change en publiant les CGU (/admin/legal). Le carrousel des gros
// tirages a son propre module (/admin/gros-tirages, pull-feed-form.ts).

export const GENERAL_SETTING_KEYS = [
  "economy.startingZeni",
  "game.timeZone",
  "decor.christmasHat",
  "catalog.newCardHours",
  "guest.createPerHourPerIp",
  "guest.retentionDays",
  "account.deletionGraceDays",
  "account.usernameChangeDays",
  "account.exportsPerDay",
  "multiAccount.retentionDays",
  "multiAccount.seenThrottleMinutes",
  "multiAccount.sharedIpCap",
  "multiAccount.minScore",
  "multiAccount.scoring",
  "multiAccount.followDevice",
  "multiAccount.followDeviceIpv4",
  "multiAccount.autoBanMaxOthers",
  "multiAccount.autoBanDays",
  "multiAccount.autoBanPerDevice",
  "multiAccount.ipv4BanDays",
] as const satisfies readonly SettingKey[];

export type GeneralSettingKey = (typeof GENERAL_SETTING_KEYS)[number];
export type GeneralSettings = SettingsOf<GeneralSettingKey>;

export const generalSettingsSchema = settingsSchemaFor(GENERAL_SETTING_KEYS);
