import type { Job, ScheduleOptions, WorkOptions } from "pg-boss";
import type { OrdersService } from "../modules/orders/orders.service";
import type { PaymentsBackgroundServiceApi } from "../modules/payments/payments.service";

type BackgroundJobData = {
  task: "expire-pending-orders" | "retry-pending-refunds";
};
type BackgroundJobHandler = (jobs: Job<BackgroundJobData>[]) => Promise<void>;

export interface BackgroundJobClient {
  createQueue(name: string): Promise<void>;
  work(
    name: string,
    options: WorkOptions,
    handler: BackgroundJobHandler,
  ): Promise<string>;
  schedule(
    name: string,
    cron: string,
    data: BackgroundJobData,
    options: ScheduleOptions,
  ): Promise<void>;
}

const ORDER_EXPIRY_JOB = "orders.expire-pending";
const REFUND_RETRY_JOB = "payments.retry-pending-refunds";
const BATCH_SIZE = 25;

const scheduleOptions: ScheduleOptions = {
  missed: "once",
  retryLimit: 5,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 600,
};

const workOptions: WorkOptions = {
  batchSize: 1,
  localConcurrency: 1,
};

export async function registerBackgroundJobs(
  boss: BackgroundJobClient,
  ordersService: Pick<OrdersService, "expirePendingOrders">,
  paymentsService: PaymentsBackgroundServiceApi,
): Promise<void> {
  await boss.createQueue(ORDER_EXPIRY_JOB);
  await boss.createQueue(REFUND_RETRY_JOB);

  await boss.work(ORDER_EXPIRY_JOB, workOptions, async () => {
    await ordersService.expirePendingOrders(new Date(), 100);
  });
  await boss.work(REFUND_RETRY_JOB, workOptions, async () => {
    await paymentsService.retryPendingRefunds(BATCH_SIZE);
  });

  await boss.schedule(
    ORDER_EXPIRY_JOB,
    "* * * * *",
    { task: "expire-pending-orders" },
    { ...scheduleOptions, key: "orders-expiry-v1" },
  );
  await boss.schedule(
    REFUND_RETRY_JOB,
    "*/5 * * * *",
    { task: "retry-pending-refunds" },
    { ...scheduleOptions, key: "pending-refunds-v1" },
  );
}
