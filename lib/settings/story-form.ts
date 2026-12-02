import type { SettingKey } from "./defaults";
import { settingsSchemaFor, type SettingsOf } from "./form";

// Réglages de /admin/histoire : l'interrupteur du mode histoire (aussi sur /admin/fonctionnalites).

export const STORY_SETTING_KEYS = ["story.enabled"] as const satisfies readonly SettingKey[];

export type StorySettingKey = (typeof STORY_SETTING_KEYS)[number];
export type StorySettings = SettingsOf<StorySettingKey>;

export const storySettingsSchema = settingsSchemaFor(STORY_SETTING_KEYS);
