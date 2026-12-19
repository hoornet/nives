import type { HomeAssistantClient } from "../ha/client.js";

/**
 * Notifications to clear once the server is up. A running server means an API
 * key is set, so the add-on's "needs an API key" notice (posted by the
 * nives-server run script in place of starting the server) no longer applies.
 * The others were posted by earlier versions and told people to use Nives
 * Cloud, which closed on 1 December 2026: the balance watch's two, the
 * integration's out-of-credit notice (it now posts under
 * `nives_out_of_credit`), and the closing notice. Home Assistant keeps
 * notifications until it restarts, so an add-on update alone would leave them.
 */
export const NOTIFICATIONS_TO_CLEAR = [
  "nives_needs_key",
  "nives_low_balance",
  "nives_balance_paused",
  "nives_usage_limit",
  "nives_cloud_closing",
];

type Notifier = Pick<HomeAssistantClient, "callService">;

/**
 * Home Assistant treats dismissing an id it does not have as a no-op, so an
 * error here means Home Assistant could not be reached or refused the call.
 * Let it through: the scheduler retries, and an old notice is not left behind.
 */
export async function clearStartupNotices(ha: Notifier, more: string[] = []): Promise<void> {
  for (const id of [...NOTIFICATIONS_TO_CLEAR, ...more]) {
    await ha.callService("persistent_notification", "dismiss", undefined, { notification_id: id });
  }
}

/**
 * Clear them once Home Assistant has had a minute to settle, retrying a few
 * times if it is not reachable yet. Returns a function that cancels it.
 */
export function scheduleClearStartupNotices(
  ha: Notifier,
  /** `more`: other ids to clear, asked for at the time. */
  { delayMs = 60_000, retryMs = 300_000, attempts = 6, more = (): string[] => [] } = {}
): () => void {
  let timer: NodeJS.Timeout | null = null;
  let left = attempts;
  const run = () => {
    left--;
    clearStartupNotices(ha, more()).catch((err) => {
      console.warn(`[notices] Could not clear old Home Assistant notifications: ${String(err)}`);
      if (left > 0) timer = setTimeout(run, retryMs);
    });
  };
  timer = setTimeout(run, delayMs);
  return () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
