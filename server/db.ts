import { asc, desc, eq, and, like, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import {
  InsertUser,
  campusIssueUpdates,
  campusIssues,
  collegeStaff,
  colleges,
  users,
  type College,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
  type IssueUrgency,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { escapeSqlLike } from "./_core/security";
import {
  ensureMemorySeeded,
  mem,
  persistMemoryStore,
} from "./db/memoryStore";

const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set([
  "PROTOCOL_CONNECTION_LOST",
  "ECONNRESET",
  "EPIPE",
]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql =
    typeof query === "string"
      ? query
      : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}

function createDb(uri: string) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 10,
    maxIdle: 5,
    idleTimeout: IDLE_TIMEOUT_MS,
  });
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }
  return drizzle(pool);
}

let _db: ReturnType<typeof createDb> | null = null;
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    const now = new Date();
    const existing = mem.users.find(u => u.openId === user.openId);
    const normalizedEmail =
      typeof user.email === "string"
        ? user.email.trim().toLowerCase()
        : (user.email ?? null);
    if (existing) {
      if (user.name !== undefined) existing.name = user.name ?? null;
      if (user.email !== undefined) existing.email = normalizedEmail;
      if (user.loginMethod !== undefined)
        existing.loginMethod = user.loginMethod ?? null;
      if (user.role !== undefined) existing.role = user.role;
      else if (user.openId === ENV.ownerOpenId) existing.role = "admin";
      existing.lastSignedIn = user.lastSignedIn ?? now;
      existing.updatedAt = now;
    } else {
      mem.users.push({
        id: mem.nextUserId++,
        openId: user.openId,
        name: user.name ?? null,
        email: normalizedEmail,
        loginMethod: user.loginMethod ?? null,
        role:
          user.role ?? (user.openId === ENV.ownerOpenId ? "admin" : "user"),
        createdAt: now,
        updatedAt: now,
        lastSignedIn: user.lastSignedIn ?? now,
      });
    }
    persistMemoryStore();
    return;
  }
  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];
    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized =
        field === "email" && typeof value === "string"
          ? value.trim().toLowerCase()
          : (value ?? null);
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);
    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }
    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0)
      updateSet.lastSignedIn = new Date();
    await db
      .insert(users)
      .values(values)
      .onDuplicateKeyUpdate({ set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    return mem.users.find(u => u.openId === openId);
  }
  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result[0];
}

export type NewCampusIssue = {
  id: string;
  collegeId: number;
  category: IssueCategory;
  location: string;
  description: string;
  urgency: IssueUrgency;
};

export async function listColleges() {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    return mem.colleges
      .map(c => ({ id: c.id, name: c.name, slug: c.slug }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  return db
    .select({ id: colleges.id, name: colleges.name, slug: colleges.slug })
    .from(colleges)
    .orderBy(asc(colleges.name));
}

export async function getCollegeBySlug(slug: string) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    return mem.collegeBySlug.get(slug) ?? null;
  }
  const [college] = await db
    .select()
    .from(colleges)
    .where(eq(colleges.slug, slug))
    .limit(1);
  return college ?? null;
}

export async function getCollegeAccess(
  slug: string,
  userId: number,
  email: string | null,
  isPlatformAdmin: boolean
) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    const college = mem.collegeBySlug.get(slug);
    if (!college) return null;
    if (isPlatformAdmin) return { college, role: "manager" as const };
    const identity = email?.trim().toLowerCase();
    const membership = mem.collegeStaff.find(
      m =>
        m.collegeId === college.id &&
        (m.userId === userId || (identity ? m.email === identity : false))
    );
    return membership ? { college, role: membership.role } : null;
  }
  const [college] = await db
    .select()
    .from(colleges)
    .where(eq(colleges.slug, slug))
    .limit(1);
  if (!college) return null;
  if (isPlatformAdmin) return { college, role: "manager" as const };
  const identity = email?.trim().toLowerCase();
  const conditions = [eq(collegeStaff.userId, userId)];
  if (identity) conditions.push(eq(collegeStaff.email, identity));
  const [membership] = await db
    .select({ role: collegeStaff.role })
    .from(collegeStaff)
    .where(and(eq(collegeStaff.collegeId, college.id), or(...conditions)))
    .limit(1);
  return membership ? { college, role: membership.role } : null;
}

export async function createCollege(input: {
  name: string;
  slug: string;
  userId: number;
  email: string;
}) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    if (mem.collegeBySlug.has(input.slug)) {
      throw new ConflictError("A college workspace with that slug already exists.");
    }
    const now = new Date();
    const college: College = {
      id: mem.nextCollegeId++,
      name: input.name,
      slug: input.slug,
      createdByUserId: input.userId,
      createdAt: now,
    };
    mem.colleges.push(college);
    mem.collegeBySlug.set(college.slug, college);
    mem.collegeStaff.push({
      id: mem.nextStaffId++,
      collegeId: college.id,
      userId: input.userId,
      email: input.email.toLowerCase(),
      role: "manager",
      createdAt: now,
    });
    persistMemoryStore();
    return college;
  }
  const existing = await getCollegeBySlug(input.slug);
  if (existing) {
    throw new ConflictError("A college workspace with that slug already exists.");
  }
  return db.transaction(async tx => {
    const result = await tx.insert(colleges).values({
      name: input.name,
      slug: input.slug,
      createdByUserId: input.userId,
    });
    const collegeId = Number(result[0].insertId);
    await tx.insert(collegeStaff).values({
      collegeId,
      userId: input.userId,
      email: input.email.toLowerCase(),
      role: "manager",
    });
    const [college] = await tx
      .select()
      .from(colleges)
      .where(eq(colleges.id, collegeId))
      .limit(1);
    return college;
  });
}

export async function addCollegeStaff(collegeId: number, email: string) {
  const db = await getDb();
  const normalized = email.trim().toLowerCase();
  if (!db) {
    ensureMemorySeeded();
    const existingUser = mem.users.find(u => u.email === normalized);
    const existingStaff = mem.collegeStaff.find(
      m => m.collegeId === collegeId && m.email === normalized
    );
    if (existingStaff) {
      existingStaff.userId = existingUser?.id ?? null;
    } else {
      mem.collegeStaff.push({
        id: mem.nextStaffId++,
        collegeId,
        email: normalized,
        userId: existingUser?.id ?? null,
        role: "staff",
        createdAt: new Date(),
      });
    }
    persistMemoryStore();
    return { email: normalized, role: "staff" as const };
  }
  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1);
  await db
    .insert(collegeStaff)
    .values({
      collegeId,
      email: normalized,
      userId: existingUser?.id ?? null,
      role: "staff",
    })
    .onDuplicateKeyUpdate({ set: { userId: existingUser?.id ?? null } });
  return { email: normalized, role: "staff" as const };
}

export async function listCollegeStaff(collegeId: number) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    return mem.collegeStaff
      .filter(m => m.collegeId === collegeId)
      .sort((a, b) => a.email.localeCompare(b.email))
      .map(m => ({ email: m.email, role: m.role, createdAt: m.createdAt }));
  }
  return db
    .select({
      email: collegeStaff.email,
      role: collegeStaff.role,
      createdAt: collegeStaff.createdAt,
    })
    .from(collegeStaff)
    .where(eq(collegeStaff.collegeId, collegeId))
    .orderBy(asc(collegeStaff.email));
}

export async function createCampusIssue(input: NewCampusIssue) {
  const db = await getDb();
  const priority: IssuePriority =
    input.urgency === "high"
      ? "high"
      : input.urgency === "low"
        ? "low"
        : "medium";
  if (!db) {
    ensureMemorySeeded();
    const now = new Date();
    const createdIssue = {
      id: input.id,
      collegeId: input.collegeId,
      category: input.category,
      location: input.location,
      description: input.description,
      urgency: input.urgency,
      priority,
      status: "open" as const,
      assignedTeam: null,
      feedback: null,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      expectedResolutionAt: null,
    };
    mem.campusIssues.push(createdIssue);
    mem.issueById.set(createdIssue.id, createdIssue);
    mem.campusIssueUpdates.push({
      id: mem.nextUpdateId++,
      issueId: input.id,
      actorRole: "system",
      status: "open",
      note: "Report received and added to the campus staff queue.",
      createdAt: now,
    });
    persistMemoryStore();
    return input.id;
  }
  await db.transaction(async tx => {
    await tx
      .insert(campusIssues)
      .values({ ...input, status: "open", priority });
    await tx.insert(campusIssueUpdates).values({
      issueId: input.id,
      actorRole: "system",
      status: "open",
      note: "Report received and added to the campus staff queue.",
    });
  });
  return input.id;
}

export async function getCampusIssue(id: string, collegeId: number) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    const issue = mem.issueById.get(id);
    return issue && issue.collegeId === collegeId ? issue : null;
  }
  const [issue] = await db
    .select()
    .from(campusIssues)
    .where(and(eq(campusIssues.id, id), eq(campusIssues.collegeId, collegeId)))
    .limit(1);
  return issue ?? null;
}

export async function getCampusIssueWithUpdates(id: string, collegeId: number) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    const row = mem.issueById.get(id);
    const issue = row && row.collegeId === collegeId ? row : undefined;
    if (!issue) return null;
    const updates = mem.campusIssueUpdates
      .filter(u => u.issueId === id)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id
      );
    return { issue, updates };
  }
  const [issue] = await db
    .select()
    .from(campusIssues)
    .where(and(eq(campusIssues.id, id), eq(campusIssues.collegeId, collegeId)))
    .limit(1);
  if (!issue) return null;
  const updates = await db
    .select()
    .from(campusIssueUpdates)
    .where(eq(campusIssueUpdates.issueId, id))
    .orderBy(asc(campusIssueUpdates.createdAt), asc(campusIssueUpdates.id));
  return { issue, updates };
}

export async function reopenCampusIssue(id: string, collegeId: number) {
  const db = await getDb();
  const issue = await getCampusIssue(id, collegeId);
  if (!issue || issue.status !== "resolved") return false;
  if (!db) {
    const now = new Date();
    issue.status = "open";
    issue.resolvedAt = null;
    issue.expectedResolutionAt = null;
    issue.updatedAt = now;
    mem.campusIssueUpdates.push({
      id: mem.nextUpdateId++,
      issueId: id,
      actorRole: "student",
      status: "open",
      note: "Student reopened the report because the issue still needs attention.",
      createdAt: now,
    });
    persistMemoryStore();
    return true;
  }
  await db.transaction(async tx => {
    await tx
      .update(campusIssues)
      .set({
        status: "open",
        resolvedAt: null,
        expectedResolutionAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(eq(campusIssues.id, id), eq(campusIssues.collegeId, collegeId))
      );
    await tx.insert(campusIssueUpdates).values({
      issueId: id,
      actorRole: "student",
      status: "open",
      note: "Student reopened the report because the issue still needs attention.",
    });
  });
  return true;
}

export async function leaveCampusFeedback(
  id: string,
  collegeId: number,
  feedback: string
) {
  const db = await getDb();
  const issue = await getCampusIssue(id, collegeId);
  if (!issue || issue.status !== "resolved" || issue.feedback) return false;
  if (!db) {
    const now = new Date();
    issue.feedback = feedback;
    issue.updatedAt = now;
    mem.campusIssueUpdates.push({
      id: mem.nextUpdateId++,
      issueId: id,
      actorRole: "student",
      status: "resolved",
      note: `Student feedback: ${feedback}`,
      createdAt: now,
    });
    persistMemoryStore();
    return true;
  }
  await db.transaction(async tx => {
    await tx
      .update(campusIssues)
      .set({ feedback, updatedAt: new Date() })
      .where(
        and(eq(campusIssues.id, id), eq(campusIssues.collegeId, collegeId))
      );
    await tx.insert(campusIssueUpdates).values({
      issueId: id,
      actorRole: "student",
      status: "resolved",
      note: `Student feedback: ${feedback}`,
    });
  });
  return true;
}

export type CampusIssueFilters = {
  collegeId: number;
  status?: IssueStatus;
  category?: IssueCategory;
  priority?: IssuePriority;
  search?: string;
};

export async function listCampusIssues(filters: CampusIssueFilters) {
  const db = await getDb();
  if (!db) {
    ensureMemorySeeded();
    const query = filters.search?.trim().toLowerCase();
    return mem.campusIssues
      .filter(issue => {
        if (issue.collegeId !== filters.collegeId) return false;
        if (filters.status && issue.status !== filters.status) return false;
        if (filters.category && issue.category !== filters.category)
          return false;
        if (filters.priority && issue.priority !== filters.priority)
          return false;
        if (query) {
          const hay = [
            issue.location,
            issue.description,
            issue.assignedTeam ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, 500);
  }
  const clauses = [eq(campusIssues.collegeId, filters.collegeId)];
  if (filters.status) clauses.push(eq(campusIssues.status, filters.status));
  if (filters.category)
    clauses.push(eq(campusIssues.category, filters.category));
  if (filters.priority)
    clauses.push(eq(campusIssues.priority, filters.priority));
  const rawQuery = filters.search?.trim();
  if (rawQuery) {
    const escaped = `%${escapeSqlLike(rawQuery)}%`;
    const searchCondition = or(
      like(campusIssues.location, escaped),
      like(campusIssues.description, escaped),
      like(campusIssues.assignedTeam, escaped)
    );
    if (searchCondition) clauses.push(searchCondition);
  }
  return db
    .select()
    .from(campusIssues)
    .where(and(...clauses))
    .orderBy(desc(campusIssues.updatedAt))
    .limit(500);
}

export type StaffIssueUpdate = {
  id: string;
  collegeId: number;
  status?: IssueStatus;
  priority?: IssuePriority;
  assignedTeam?: string | null;
  note?: string;
  estimateHours?: number | null;
};

export async function updateCampusIssueByStaff(input: StaffIssueUpdate) {
  const db = await getDb();
  const issue = await getCampusIssue(input.id, input.collegeId);
  if (!issue) return null;
  const now = new Date();
  const nextStatus = input.status ?? issue.status;
  const changes: Partial<typeof campusIssues.$inferInsert> = { updatedAt: now };
  if (input.status !== undefined) changes.status = input.status;
  if (input.priority !== undefined) changes.priority = input.priority;
  if (input.assignedTeam !== undefined)
    changes.assignedTeam = input.assignedTeam;
  if (input.status === "resolved" && issue.status !== "resolved")
    changes.resolvedAt = now;
  else if (input.status !== undefined && input.status !== "resolved")
    changes.resolvedAt = null;
  if (input.estimateHours !== undefined && input.status !== "resolved")
    changes.expectedResolutionAt =
      input.estimateHours === null
        ? null
        : new Date(now.getTime() + input.estimateHours * 3_600_000);
  const details: string[] = [];
  if (input.status && input.status !== issue.status)
    details.push(
      input.status === "resolved"
        ? "Marked resolved."
        : `Status changed to ${input.status.replace("_", " ")}.`
    );
  if (input.priority && input.priority !== issue.priority)
    details.push(`Priority set to ${input.priority}.`);
  if (
    input.assignedTeam !== undefined &&
    input.assignedTeam !== issue.assignedTeam
  )
    details.push(
      input.assignedTeam
        ? `Assigned to ${input.assignedTeam}.`
        : "Team assignment cleared."
    );
  if (input.estimateHours !== undefined && input.status !== "resolved")
    details.push(
      input.estimateHours === null
        ? "Resolution estimate cleared."
        : `Estimated resolution in about ${input.estimateHours} hour${input.estimateHours === 1 ? "" : "s"}.`
    );
  if (input.note?.trim()) details.push(input.note.trim());
  const eventNote = details.join(" ") || "Campus team reviewed the report.";
  if (!db) {
    Object.assign(issue, changes);
    mem.campusIssueUpdates.push({
      id: mem.nextUpdateId++,
      issueId: input.id,
      actorRole: "staff",
      status: nextStatus,
      note: eventNote.slice(0, 1000),
      createdAt: now,
    });
    persistMemoryStore();
    return issue;
  }
  await db.transaction(async tx => {
    await tx
      .update(campusIssues)
      .set(changes)
      .where(
        and(
          eq(campusIssues.id, input.id),
          eq(campusIssues.collegeId, input.collegeId)
        )
      );
    await tx.insert(campusIssueUpdates).values({
      issueId: input.id,
      actorRole: "staff",
      status: nextStatus,
      note: eventNote.slice(0, 1000),
    });
  });
  return getCampusIssue(input.id, input.collegeId);
}

type AnalyticsRow = {
  status: IssueStatus;
  category: IssueCategory;
  location: string;
  createdAt: Date;
  resolvedAt: Date | null;
  expectedResolutionAt: Date | null;
};

export function computeCampusAnalytics(rows: AnalyticsRow[]) {
  const topCounts = (key: "category" | "location") => {
    const counts = new Map<string, number>();
    for (const issue of rows) {
      counts.set(issue[key], (counts.get(issue[key]) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) =>
      key === "category"
        ? { category: value, count }
        : { location: value, count }
    )
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  };

  const resolved = rows.filter(
    issue => issue.status === "resolved" && issue.resolvedAt
  );
  const averageResolutionHours = resolved.length
    ? Math.round(
        (resolved.reduce(
          (sum, issue) =>
            sum +
            (issue.resolvedAt!.getTime() - issue.createdAt.getTime()) /
              3_600_000,
          0
        ) /
          resolved.length) *
          10
      ) / 10
    : null;

  const estimatedResolved = resolved.filter(
    issue => issue.expectedResolutionAt
  );
  const onTimeResolutions = estimatedResolved.filter(
    issue => issue.resolvedAt! <= issue.expectedResolutionAt!
  ).length;

  return {
    total: rows.length,
    open: rows.filter(issue => issue.status === "open").length,
    inProgress: rows.filter(issue => issue.status === "in_progress").length,
    resolved: rows.filter(issue => issue.status === "resolved").length,
    averageResolutionHours,
    onTimeResolutionRate: estimatedResolved.length
      ? Math.round((onTimeResolutions / estimatedResolved.length) * 100)
      : null,
    topCategories: topCounts("category") as {
      category: IssueCategory;
      count: number;
    }[],
    topLocations: topCounts("location") as {
      location: string;
      count: number;
    }[],
  };
}

export async function getCampusAnalytics(collegeId: number) {
  const db = await getDb();
  const rows = !db
    ? (ensureMemorySeeded(),
      mem.campusIssues
        .filter(issue => issue.collegeId === collegeId)
        .map(issue => ({
          status: issue.status,
          category: issue.category,
          location: issue.location,
          createdAt: issue.createdAt,
          resolvedAt: issue.resolvedAt,
          expectedResolutionAt: issue.expectedResolutionAt,
        })))
    : await db
        .select({
          status: campusIssues.status,
          category: campusIssues.category,
          location: campusIssues.location,
          createdAt: campusIssues.createdAt,
          resolvedAt: campusIssues.resolvedAt,
          expectedResolutionAt: campusIssues.expectedResolutionAt,
        })
        .from(campusIssues)
        .where(eq(campusIssues.collegeId, collegeId));

  return computeCampusAnalytics(rows);
}
