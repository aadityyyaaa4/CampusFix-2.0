import fs from "node:fs";
import path from "node:path";
import type {
  CampusIssue,
  CampusIssueUpdate,
  College,
  CollegeStaffMember,
  User,
} from "../../drizzle/schema";

function slugForCollege(name: string, instituteCode: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
    .replace(/-+$/g, "");
  return `${base}-${instituteCode.toLowerCase()}`;
}

export type MemoryStore = {
  initialized: boolean;
  nextUserId: number;
  nextCollegeId: number;
  nextStaffId: number;
  nextUpdateId: number;
  localStaffPasscodeHash: string | null;
  users: User[];
  colleges: College[];
  collegeStaff: CollegeStaffMember[];
  campusIssues: CampusIssue[];
  campusIssueUpdates: CampusIssueUpdate[];
  collegeBySlug: Map<string, College>;
  issueById: Map<string, CampusIssue>;
};

export const mem: MemoryStore = {
  initialized: false,
  nextUserId: 1,
  nextCollegeId: 1,
  nextStaffId: 1,
  nextUpdateId: 1,
  localStaffPasscodeHash: null,
  users: [],
  colleges: [],
  collegeStaff: [],
  campusIssues: [],
  campusIssueUpdates: [],
  collegeBySlug: new Map(),
  issueById: new Map(),
};

type SerializedStore = {
  nextUserId: number;
  nextCollegeId: number;
  nextStaffId: number;
  nextUpdateId: number;
  localStaffPasscodeHash: string | null;
  users: User[];
  colleges: College[];
  collegeStaff: CollegeStaffMember[];
  campusIssues: CampusIssue[];
  campusIssueUpdates: CampusIssueUpdate[];
};

const DEFAULT_STORE_FILE = path.resolve(
  process.cwd(),
  ".data",
  "campusfix-store.json"
);

function shouldUseDiskPersistence(overridePath?: string): boolean {
  if (overridePath) return true;
  if (process.env.VITEST) return false;
  return true;
}

function reviveDates<T extends Record<string, unknown>>(
  row: T,
  keys: (keyof T)[]
): T {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === "string") {
      (row as Record<string, unknown>)[key as string] = new Date(val);
    }
  }
  return row;
}

export function rebuildMemoryIndexes(): void {
  mem.collegeBySlug.clear();
  for (const college of mem.colleges) {
    mem.collegeBySlug.set(college.slug, college);
  }
  mem.issueById.clear();
  for (const issue of mem.campusIssues) {
    mem.issueById.set(issue.id, issue);
  }
}

export function persistMemoryStore(storePath = DEFAULT_STORE_FILE): void {
  if (!shouldUseDiskPersistence(storePath === DEFAULT_STORE_FILE ? undefined : storePath)) {
    return;
  }
  try {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload: SerializedStore = {
      nextUserId: mem.nextUserId,
      nextCollegeId: mem.nextCollegeId,
      nextStaffId: mem.nextStaffId,
      nextUpdateId: mem.nextUpdateId,
      localStaffPasscodeHash: mem.localStaffPasscodeHash,
      users: mem.users,
      colleges: mem.colleges,
      collegeStaff: mem.collegeStaff,
      campusIssues: mem.campusIssues,
      campusIssueUpdates: mem.campusIssueUpdates,
    };
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.renameSync(tmpPath, storePath);
  } catch (err) {
    console.warn("[CampusFix] Failed to persist local store snapshot:", err);
  }
}

export function hydrateMemoryStoreFromDisk(
  storePath = DEFAULT_STORE_FILE
): boolean {
  if (!fs.existsSync(storePath)) return false;
  try {
    const raw = fs.readFileSync(storePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<SerializedStore>;
    if (!Array.isArray(parsed.colleges) || parsed.colleges.length === 0) {
      return false;
    }
    mem.nextUserId = Number(parsed.nextUserId) || 1;
    mem.nextCollegeId = Number(parsed.nextCollegeId) || 1;
    mem.nextStaffId = Number(parsed.nextStaffId) || 1;
    mem.nextUpdateId = Number(parsed.nextUpdateId) || 1;
    mem.localStaffPasscodeHash = parsed.localStaffPasscodeHash ?? null;
    mem.users = (parsed.users ?? []).map(u =>
      reviveDates(u, ["createdAt", "updatedAt", "lastSignedIn"])
    );
    mem.colleges = (parsed.colleges ?? []).map(c =>
      reviveDates(c, ["createdAt"])
    );
    mem.collegeStaff = (parsed.collegeStaff ?? []).map(m =>
      reviveDates(m, ["createdAt"])
    );
    mem.campusIssues = (parsed.campusIssues ?? []).map(i =>
      reviveDates(i, [
        "createdAt",
        "updatedAt",
        "resolvedAt",
        "expectedResolutionAt",
      ])
    );
    mem.campusIssueUpdates = (parsed.campusIssueUpdates ?? []).map(u =>
      reviveDates(u, ["createdAt"])
    );
    rebuildMemoryIndexes();
    return true;
  } catch (err) {
    console.warn("[CampusFix] Failed to load local store snapshot:", err);
    return false;
  }
}

export function ensureMemorySeeded(): void {
  if (mem.initialized) return;
  mem.initialized = true;

  if (shouldUseDiskPersistence() && hydrateMemoryStoreFromDisk()) {
    return;
  }

  try {
    const directoryPath = path.resolve(
      process.cwd(),
      "data/pune-engineering-colleges-2025-26.json"
    );
    if (fs.existsSync(directoryPath)) {
      const manifest = JSON.parse(fs.readFileSync(directoryPath, "utf8")) as {
        institutes?: Array<{ capInstituteCode: string; name: string }>;
      };
      const now = new Date();
      for (const inst of manifest.institutes ?? []) {
        const college: College = {
          id: mem.nextCollegeId++,
          name: inst.name,
          slug: slugForCollege(inst.name, inst.capInstituteCode),
          createdByUserId: 0,
          createdAt: now,
        };
        mem.colleges.push(college);
        mem.collegeBySlug.set(college.slug, college);
      }
      persistMemoryStore();
    }
  } catch (err) {
    console.warn("[CampusFix] Failed to load Pune college directory:", err);
  }
}

export function getLocalStaffPasscodeHash(): string | null {
  ensureMemorySeeded();
  return mem.localStaffPasscodeHash;
}

export function claimLocalStaffPasscodeHash(hash: string): boolean {
  ensureMemorySeeded();
  if (mem.localStaffPasscodeHash) return false;
  mem.localStaffPasscodeHash = hash;
  persistMemoryStore();
  return true;
}

export function resetMemoryStoreForTests(): void {
  mem.initialized = false;
  mem.nextUserId = 1;
  mem.nextCollegeId = 1;
  mem.nextStaffId = 1;
  mem.nextUpdateId = 1;
  mem.localStaffPasscodeHash = null;
  mem.users = [];
  mem.colleges = [];
  mem.collegeStaff = [];
  mem.campusIssues = [];
  mem.campusIssueUpdates = [];
  mem.collegeBySlug.clear();
  mem.issueById.clear();
}
