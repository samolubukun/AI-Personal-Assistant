import type { Platform } from "./platforms.js";
import * as telegram from "./telegram-api.js";

export const sendChannelText: Record<Platform, (chatId: string, text: string) => Promise<unknown>> = {
  telegram: (chatId, text) => telegram.sendMessage(Number(chatId), text),
  whatsapp: async () => {
    throw new Error("WhatsApp messenger not yet configured");
  },
  discord: async () => {
    throw new Error("Discord messenger not yet configured");
  },
  slack: async () => {
    throw new Error("Slack messenger not yet configured");
  },
};
