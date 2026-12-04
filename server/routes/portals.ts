import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config.js";
import type { DbAdapter } from "../db/types.js";
import { getClientIp, requireReadyAuth, requireRole } from "../middleware/auth.js";
import { recordAccountAudit } from "../services/securityLog.js";

export interface PortalDto {
  slotNumber: number;
  code: string;
  name: string;
  isActive: boolean;
  updatedAt: string;
}

function mapPortalRow(row: {
  slot_number: number;
  code: string;
  name: string;
  is_active: boolean;
  updated_at: string | Date;
}): PortalDto {
  return {
    slotNumber: row.slot_number,
    code: row.code,
    name: row.name,
    isActive: row.is_active,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export function registerPortalRoutes(
  app: FastifyInstance,
  deps: { db: DbAdapter; config: AppConfig },
): void {
  const { db, config } = deps;

  app.get("/api/portals", async (request, reply) => {
    const authUser = await requireReadyAuth(request, reply, db, config);
    if (!authUser) return;

    const onlyActive = authUser.role === "USER";
    const res = await db.query<{
      slot_number: number;
      code: string;
      name: string;
      is_active: boolean;
      updated_at: string | Date;
    }>(
      onlyActive
        ? `SELECT slot_number, code, name, is_active, updated_at
           FROM portals WHERE is_active = TRUE ORDER BY slot_number ASC`
        : `SELECT slot_number, code, name, is_active, updated_at
           FROM portals ORDER BY slot_number ASC`,
    );

    return { portals: res.rows.map(mapPortalRow) };
  });

  // Explicitly block creating a 6th slot or deleting any permanent slot.
  app.post("/api/admin/portals", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;
    return reply.code(405).send({
      error: "Exactly five permanent portal slots exist (1..5); new slots cannot be created.",
    });
  });

  app.delete("/api/admin/portals/:slotNumber", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;
    return reply.code(405).send({
      error: "Permanent portal slots cannot be deleted; deactivate the slot instead.",
    });
  });

  app.patch<{
    Params: { slotNumber: string };
    Body: { name?: string; code?: string; isActive?: boolean };
  }>("/api/admin/portals/:slotNumber", async (request, reply) => {
    const authUser = await requireRole(request, reply, db, config, [
      "ADMIN",
      "DEVELOPER",
    ]);
    if (!authUser) return;

    const slotNumber = Number.parseInt(request.params.slotNumber, 10);
    if (!Number.isInteger(slotNumber) || slotNumber < 1 || slotNumber > 5) {
      return reply
        .code(400)
        .send({ error: "Portal slot must be between 1 and 5." });
    }

    const name =
      request.body?.name !== undefined ? request.body.name.trim() : undefined;
    const code =
      request.body?.code !== undefined
        ? request.body.code.trim().toUpperCase()
        : undefined;
    const isActive = request.body?.isActive;

    if (name !== undefined && (name.length < 1 || name.length > 64)) {
      return reply
        .code(400)
        .send({ error: "Portal name must be between 1 and 64 characters." });
    }
    if (code !== undefined && !/^[A-Z0-9_-]{2,32}$/.test(code)) {
      return reply.code(400).send({
        error: "Portal code must be 2–32 chars matching A-Z, 0-9, _ or -.",
      });
    }
    if (isActive !== undefined && typeof isActive !== "boolean") {
      return reply.code(400).send({ error: "isActive must be a boolean." });
    }

    try {
      const updated = await db.withTransaction(async (tx) => {
        const currentRes = await tx.query<{
          slot_number: number;
          code: string;
          name: string;
          is_active: boolean;
          updated_at: string | Date;
        }>(
          "SELECT slot_number, code, name, is_active, updated_at FROM portals WHERE slot_number = $1 FOR UPDATE",
          [slotNumber],
        );

        const current = currentRes.rows[0];
        if (!current) return null;

        const nextName = name ?? current.name;
        const nextCode = code ?? current.code;
        const nextActive = isActive ?? current.is_active;

        const updRes = await tx.query<{
          slot_number: number;
          code: string;
          name: string;
          is_active: boolean;
          updated_at: string | Date;
        }>(
          `UPDATE portals
           SET name = $2, code = $3, is_active = $4, updated_by = $5, updated_at = NOW()
           WHERE slot_number = $1
           RETURNING slot_number, code, name, is_active, updated_at`,
          [slotNumber, nextName, nextCode, nextActive, authUser.id],
        );

        await recordAccountAudit(tx, {
          actorUserId: authUser.id,
          targetUserId: null,
          action: "PORTAL_UPDATED",
          oldValue: {
            slotNumber: current.slot_number,
            code: current.code,
            name: current.name,
            isActive: current.is_active,
          },
          newValue: {
            slotNumber,
            code: nextCode,
            name: nextName,
            isActive: nextActive,
          },
          ipAddress: getClientIp(request),
        });

        return updRes.rows[0];
      });

      if (!updated) {
        return reply.code(404).send({ error: "Portal slot not found." });
      }

      return { portal: mapPortalRow(updated) };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("unique") || msg.includes("duplicate")) {
        return reply
          .code(409)
          .send({ error: "Portal code already exists on another slot." });
      }
      throw error;
    }
  });
}
