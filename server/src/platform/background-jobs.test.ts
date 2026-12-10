import { describe, expect, it, vi } from "vitest";
import type { BackgroundJobClient } from "./background-jobs";
import { registerBackgroundJobs } from "./background-jobs";

function createJobClient() {
  const handlers = new Map<
    string,
    Parameters<BackgroundJobClient["work"]>[2]
  >();
  const queueCalls: string[] = [];
  const workCalls: Array<{ name: string; options: object }> = [];
  const schedules: Array<Parameters<BackgroundJobClient["schedule"]>> = [];
  const boss: BackgroundJobClient = {
    async createQueue(name) {
      queueCalls.push(name);
    },
    async work(name, options, handler) {
      workCalls.push({ name, options });
      handlers.set(name, handler);
      return name;
    },
    async schedule(...args) {
      schedules.push(args);
    },
  };
  return { boss, handlers, queueCalls, workCalls, schedules };
}

describe("background jobs", () => {
  it("registers stable schedules and runs bounded expiry and refund batches", async () => {
    const { boss, handlers, queueCalls, workCalls, schedules } =
      createJobClient();
    const expirePendingOrders = vi.fn(async () => 2);
    const retryPendingRefunds = vi.fn(async () => 1);

    await registerBackgroundJobs(
      boss,
      { expirePendingOrders },
      { retryPendingRefunds },
    );

    expect(queueCalls).toEqual([
      "orders.expire-pending",
      "payments.retry-pending-refunds",
    ]);
    expect(schedules).toHaveLength(2);
    expect(schedules[0]).toMatchObject([
      "orders.expire-pending",
      "* * * * *",
      { task: "expire-pending-orders" },
      { key: "orders-expiry-v1", retryLimit: 5, missed: "once" },
    ]);
    expect(schedules[1]).toMatchObject([
      "payments.retry-pending-refunds",
      "*/5 * * * *",
      { task: "retry-pending-refunds" },
      { key: "pending-refunds-v1", retryLimit: 5, missed: "once" },
    ]);
    expect(workCalls).toEqual([
      {
        name: "orders.expire-pending",
        options: { batchSize: 1, localConcurrency: 1 },
      },
      {
        name: "payments.retry-pending-refunds",
        options: { batchSize: 1, localConcurrency: 1 },
      },
    ]);

    const expiryHandler = handlers.get("orders.expire-pending");
    const refundHandler = handlers.get("payments.retry-pending-refunds");
    if (!expiryHandler || !refundHandler) {
      throw new Error("Background workers were not registered");
    }
    await expiryHandler([]);
    await refundHandler([]);

    expect(expirePendingOrders).toHaveBeenCalledWith(expect.any(Date), 100);
    expect(retryPendingRefunds).toHaveBeenCalledWith(25);
  });

  it("propagates worker errors so pg-boss can retry failed jobs", async () => {
    const { boss, handlers } = createJobClient();
    const retryPendingRefunds = vi
      .fn()
      .mockRejectedValue(new Error("provider unavailable"));

    await registerBackgroundJobs(
      boss,
      { expirePendingOrders: async () => 0 },
      { retryPendingRefunds },
    );
    const refundHandler = handlers.get("payments.retry-pending-refunds");
    if (!refundHandler) {
      throw new Error("Refund worker was not registered");
    }

    await expect(refundHandler([])).rejects.toThrow("provider unavailable");
  });
});
