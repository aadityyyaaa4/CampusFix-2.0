import { beforeEach, describe, expect, it } from "vitest";
import type { TrpcContext } from "./_core/context";
import { resetMemoryStoreForTests } from "./db/memoryStore";
import { appRouter } from "./routers";

function makeContext(
  user: TrpcContext["user"] = null
): TrpcContext {
  return {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

const adminUser: NonNullable<TrpcContext["user"]> = {
  id: 1,
  openId: "admin-1",
  email: "admin@campusfix.local",
  name: "Platform Admin",
  loginMethod: "local",
  role: "admin",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

const staffUser: NonNullable<TrpcContext["user"]> = {
  id: 2,
  openId: "staff-2",
  email: "facilities@college-a.edu",
  name: "College A Staff",
  loginMethod: "local",
  role: "user",
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

describe("campus router domain & tenant isolation", () => {
  beforeEach(() => {
    resetMemoryStoreForTests();
  });

  it("loads the Pune engineering college directory and supports full public report lifecycle", async () => {
    const publicCaller = appRouter.createCaller(makeContext());
    const colleges = await publicCaller.campus.colleges();
    expect(colleges.length).toBe(78);
    const collegeSlug = colleges[0]!.slug;

    const created = await publicCaller.campus.submit({
      collegeSlug,
      category: "wifi",
      location: "Library 2nd Floor",
      description: "Access point near east study tables keeps dropping.",
      urgency: "high",
    });
    expect(created.id).toMatch(/^[A-Za-z0-9_-]{8,32}$/);

    const tracked = await publicCaller.campus.track({
      collegeSlug,
      id: created.id,
    });
    expect(tracked).not.toBeNull();
    expect(tracked?.issue.status).toBe("open");
    // Public projection omits internal staff assignment fields
    expect("assignedTeam" in (tracked?.issue ?? {})).toBe(false);
    expect(tracked?.updates).toHaveLength(1);

    // Staff resolves the report
    const adminCaller = appRouter.createCaller(makeContext(adminUser));
    await adminCaller.campus.staffUpdate({
      collegeSlug,
      id: created.id,
      status: "resolved",
      priority: "urgent",
      assignedTeam: "Campus Network Ops",
      note: "Replaced failing PoE injector.",
    });

    const afterResolve = await publicCaller.campus.track({
      collegeSlug,
      id: created.id,
    });
    expect(afterResolve?.issue.status).toBe("resolved");
    expect(afterResolve?.updates).toHaveLength(2);

    // Student submits feedback once
    const fb = await publicCaller.campus.feedback({
      collegeSlug,
      id: created.id,
      feedback: "Signal is stable now, thank you!",
    });
    expect(fb.success).toBe(true);

    // Duplicate feedback is rejected
    await expect(
      publicCaller.campus.feedback({
        collegeSlug,
        id: created.id,
        feedback: "Second feedback attempt",
      })
    ).rejects.toThrow();
  });

  it("enforces tenant isolation across colleges and rejects unauthorized staff", async () => {
    const adminCaller = appRouter.createCaller(makeContext(adminUser));
    const colleges = await adminCaller.campus.colleges();
    const collegeA = colleges[0]!;
    const collegeB = colleges[1]!;

    // Grant staffUser access ONLY to collegeA
    await adminCaller.campus.addStaff({
      collegeSlug: collegeA.slug,
      email: "facilities@college-a.edu",
    });

    const publicCaller = appRouter.createCaller(makeContext());
    const reportInB = await publicCaller.campus.submit({
      collegeSlug: collegeB.slug,
      category: "safety",
      location: "Main Gate",
      description: "Floodlight near main entrance is flickering.",
      urgency: "high",
    });

    // Cannot track College B's report under College A's slug
    const crossTrack = await publicCaller.campus.track({
      collegeSlug: collegeA.slug,
      id: reportInB.id,
    });
    expect(crossTrack).toBeNull();

    // College A staff can view College A queue, but is forbidden from College B
    const staffCaller = appRouter.createCaller(makeContext(staffUser));
    await expect(
      staffCaller.campus.staffList({ collegeSlug: collegeA.slug })
    ).resolves.toEqual([]);
    await expect(
      staffCaller.campus.staffList({ collegeSlug: collegeB.slug })
    ).rejects.toThrow(/staff access/i);

    // Non-manager staff cannot invite additional staff
    await expect(
      staffCaller.campus.addStaff({
        collegeSlug: collegeA.slug,
        email: "another@college-a.edu",
      })
    ).rejects.toThrow(/manager/i);

    // Unauthenticated callers cannot access staff endpoints
    await expect(
      publicCaller.campus.staffList({ collegeSlug: collegeA.slug })
    ).rejects.toThrow();
  });

  it("rejects malformed tracking IDs and returns CONFLICT on duplicate college slug", async () => {
    const adminCaller = appRouter.createCaller(makeContext(adminUser));
    await adminCaller.campus.createCollege({
      name: "Test Engineering Institute",
      slug: "test-engineering-institute",
    });

    await expect(
      adminCaller.campus.createCollege({
        name: "Duplicate Institute",
        slug: "test-engineering-institute",
      })
    ).rejects.toThrow(/already exists/i);

    const publicCaller = appRouter.createCaller(makeContext());
    await expect(
      publicCaller.campus.track({
        collegeSlug: "test-engineering-institute",
        id: "invalid id!!",
      })
    ).rejects.toThrow();
  });

  it("supports reopen, staff queue filtering, and analytics computation", async () => {
    const publicCaller = appRouter.createCaller(makeContext());
    const adminCaller = appRouter.createCaller(makeContext(adminUser));
    const colleges = await publicCaller.campus.colleges();
    const collegeSlug = colleges[0]!.slug;

    const first = await publicCaller.campus.submit({
      collegeSlug,
      category: "facilities",
      location: "Hostel Block A",
      description: "Water cooler tap leaking continuously.",
      urgency: "high",
    });
    const second = await publicCaller.campus.submit({
      collegeSlug,
      category: "wifi",
      location: "Computer Lab 3",
      description: "100%_lab router drops every 15 minutes.",
      urgency: "low",
    });

    await adminCaller.campus.staffUpdate({
      collegeSlug,
      id: first.id,
      status: "in_progress",
      priority: "urgent",
      assignedTeam: "Plumbing",
      estimateHours: 6,
      note: "Technician dispatched.",
    });
    await adminCaller.campus.staffUpdate({
      collegeSlug,
      id: first.id,
      status: "resolved",
      priority: "urgent",
      assignedTeam: "Plumbing",
      note: "Valve replaced.",
    });

    // Student reopens the resolved report
    const reopened = await publicCaller.campus.reopen({
      collegeSlug,
      id: first.id,
    });
    expect(reopened.success).toBe(true);

    const afterReopen = await publicCaller.campus.track({
      collegeSlug,
      id: first.id,
    });
    expect(afterReopen?.issue.status).toBe("open");

    // Re-resolve so analytics captures a resolved report with estimate
    await adminCaller.campus.staffUpdate({
      collegeSlug,
      id: first.id,
      status: "in_progress",
      priority: "high",
      estimateHours: 4,
    });
    await adminCaller.campus.staffUpdate({
      collegeSlug,
      id: first.id,
      status: "resolved",
      priority: "high",
    });

    const wifiOnly = await adminCaller.campus.staffList({
      collegeSlug,
      category: "wifi",
      search: "100%_lab",
    });
    expect(wifiOnly).toHaveLength(1);
    expect(wifiOnly[0]?.id).toBe(second.id);

    const analytics = await adminCaller.campus.analytics({ collegeSlug });
    expect(analytics.total).toBe(2);
    expect(analytics.open).toBe(1);
    expect(analytics.resolved).toBe(1);
    expect(analytics.onTimeResolutionRate).toBe(100);
    expect(analytics.averageResolutionHours).not.toBeNull();
    expect(analytics.topCategories.length).toBeGreaterThanOrEqual(2);
  });

  it("persists and rehydrates local store snapshots atomically across restarts", async () => {
    const os = await import("node:os");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const {
      hydrateMemoryStoreFromDisk,
      mem,
      persistMemoryStore,
      resetMemoryStoreForTests,
    } = await import("./db/memoryStore");

    const publicCaller = appRouter.createCaller(makeContext());
    const colleges = await publicCaller.campus.colleges();
    const collegeSlug = colleges[0]!.slug;

    const created = await publicCaller.campus.submit({
      collegeSlug,
      category: "classroom",
      location: "Room 402",
      description: "Projector HDMI port is loose.",
      urgency: "medium",
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "campusfix-store-"));
    const snapshotPath = path.join(tmpDir, "store.json");
    try {
      persistMemoryStore(snapshotPath);
      expect(fs.existsSync(snapshotPath)).toBe(true);

      resetMemoryStoreForTests();
      expect(mem.campusIssues).toHaveLength(0);

      const loaded = hydrateMemoryStoreFromDisk(snapshotPath);
      expect(loaded).toBe(true);
      expect(mem.issueById.get(created.id)?.location).toBe("Room 402");
      expect(mem.collegeBySlug.get(collegeSlug)).toBeDefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
