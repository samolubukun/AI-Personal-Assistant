import { tasks } from "@trigger.dev/sdk";

tasks.onFailure(async ({ ctx, error }) => {
  console.error(`Task ${ctx.task.id} (${ctx.run.id}) failed:`, error);
});
