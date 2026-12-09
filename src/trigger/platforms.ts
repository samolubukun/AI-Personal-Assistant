export const PLATFORMS = ["telegram", "whatsapp", "discord", "slack"] as const;
export type Platform = (typeof PLATFORMS)[number];
