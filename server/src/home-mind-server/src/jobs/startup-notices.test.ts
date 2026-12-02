import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTIFICATIONS_TO_CLEAR, clearStartupNotices, scheduleClearStartupNotices } from "./startup-notices.js";

function fakeHa() {
  return { callService: vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined) };
}

const dismissed = (ha: ReturnType<typeof fakeHa>) =>
  ha.callService.mock.calls
    .filter((c) => c[0] === "persistent_notification" && c[1] === "dismiss")
    .map((c) => (c[3] as { notification_id: string }).notification_id);

describe("clearStartupNotices", () => {
  it("clears the no-key notice and every notice that pointed at Nives Cloud, and posts nothing", async () => {
    const ha = fakeHa();

    await clearStartupNotices(ha as never);

    expect(dismissed(ha)).toEqual([
      "nives_needs_key",
      "nives_low_balance",
      "nives_balance_paused",
      "nives_usage_limit",
      "nives_cloud_closing",
    ]);
    expect(ha.callService).toHaveBeenCalledTimes(NOTIFICATIONS_TO_CLEAR.length);
  });

  it("lets a failure through, so the caller can retry", async () => {
    const ha = fakeHa();
    ha.callService.mockRejectedValue(new Error("HA unreachable"));

    await expect(clearStartupNotices(ha as never)).rejects.toThrow("HA unreachable");
  });
});

describe("scheduleClearStartupNotices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits for Home Assistant to settle, then retries until everything is cleared", async () => {
    const ha = fakeHa();
    let failures = 2;
    ha.callService.mockImplementation(async () => {
      if (failures-- > 0) throw new Error("HA not ready");
      return undefined;
    });

    scheduleClearStartupNotices(ha as never, { delayMs: 1000, retryMs: 5000, attempts: 6 });
    expect(ha.callService).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000); // first try fails at the first dismissal
    await vi.advanceTimersByTimeAsync(5000); // so does the second
    await vi.advanceTimersByTimeAsync(5000); // the third clears everything
    await vi.advanceTimersByTimeAsync(60_000); // and nothing more after that

    expect(ha.callService).toHaveBeenCalledTimes(2 + NOTIFICATIONS_TO_CLEAR.length);
  });

  it("gives up after the last attempt", async () => {
    const ha = fakeHa();
    ha.callService.mockRejectedValue(new Error("HA unreachable"));

    scheduleClearStartupNotices(ha as never, { delayMs: 1000, retryMs: 5000, attempts: 3 });
    await vi.advanceTimersByTimeAsync(120_000);

    expect(ha.callService).toHaveBeenCalledTimes(3);
  });

  it("can be cancelled before it runs", async () => {
    const ha = fakeHa();

    const cancel = scheduleClearStartupNotices(ha as never, { delayMs: 1000 });
    cancel();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(ha.callService).not.toHaveBeenCalled();
  });
});
