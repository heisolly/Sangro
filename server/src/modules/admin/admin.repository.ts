import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { decodeProductCursor, encodeCursor } from "../catalog/pagination";
import type { AdminAuditLogQuery } from "./admin.schemas";

export type AdminAuditLogView = {
  id: string;
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  createdAt: string;
};

export type AdminAuditLogPage = {
  items: AdminAuditLogView[];
  nextCursor: string | null;
};

export interface AdminRepository {
  listAuditLogs(query: AdminAuditLogQuery): Promise<AdminAuditLogPage>;
}

const auditLogSelect = {
  id: true,
  actorUserId: true,
  action: true,
  entityType: true,
  entityId: true,
  reason: true,
  before: true,
  after: true,
  createdAt: true,
} satisfies Prisma.AdminAuditLogSelect;

type AuditLogRecord = Prisma.AdminAuditLogGetPayload<{
  select: typeof auditLogSelect;
}>;

function toAuditLogView(record: AuditLogRecord): AdminAuditLogView {
  return {
    id: record.id,
    actorUserId: record.actorUserId,
    action: record.action,
    entityType: record.entityType,
    entityId: record.entityId,
    reason: record.reason,
    before: record.before,
    after: record.after,
    createdAt: record.createdAt.toISOString(),
  };
}

export class PrismaAdminRepository implements AdminRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listAuditLogs(query: AdminAuditLogQuery): Promise<AdminAuditLogPage> {
    const cursor = query.cursor ? decodeProductCursor(query.cursor) : null;
    const cursorCreatedAt = cursor ? new Date(cursor.createdAt) : null;
    const records = await this.prisma.adminAuditLog.findMany({
      where: {
        ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(cursor && cursorCreatedAt
          ? {
              OR: [
                { createdAt: { lt: cursorCreatedAt } },
                { createdAt: cursorCreatedAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.limit + 1,
      select: auditLogSelect,
    });
    const hasMore = records.length > query.limit;
    const items = (hasMore ? records.slice(0, query.limit) : records).map(
      toAuditLogView,
    );
    const lastItem = items.at(-1);
    return {
      items,
      nextCursor:
        hasMore && lastItem
          ? encodeCursor({
              id: lastItem.id,
              createdAt: lastItem.createdAt,
            })
          : null,
    };
  }
}
