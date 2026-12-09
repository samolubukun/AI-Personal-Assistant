import type { HexclaveConfig } from "@hexclave/js";
import { defineHexclaveConfig } from "@hexclave/js";

export const config: HexclaveConfig = defineHexclaveConfig({
  apps: {
    installed: {
      authentication: { enabled: true },
      emails: { enabled: true },
      analytics: { enabled: true },
      clickmaps: { enabled: true },
      "session-replays": { enabled: true },
    },
  },
  auth: {
    allowSignUp: true,
    otp: { allowSignIn: true },
    password: { allowSignIn: false },
    oauth: {
      accountMergeStrategy: "link_method",
      providers: {
        google: { type: "google", allowSignIn: true, allowConnectedAccounts: true },
      },
    },
  },
});
