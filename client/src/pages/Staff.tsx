import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Check,
  GraduationCap,
  LogOut,
  MapPin,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import {
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_LABELS,
  formatCampusDate,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
} from "@shared/campus";
import { setAuthToken } from "@/lib/authMemory";
import { trpc } from "@/lib/trpc";
import CollegePicker from "@/components/CollegePicker";
import StaffGate from "@/components/staff/StaffGate";
import StaffMetrics from "@/components/staff/StaffMetrics";
import StaffInviteCard from "@/components/staff/StaffInviteCard";
import StaffIssueDetail from "@/components/staff/StaffIssueDetail";

export default function Staff() {
  const auth = trpc.auth.me.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();
  const colleges = trpc.campus.colleges.useQuery();
  const [collegeSlug, setCollegeSlug] = useState(
    new URLSearchParams(location.search).get("college") || ""
  );
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!colleges.data) return;
    if (!colleges.data.some(college => college.slug === collegeSlug))
      setCollegeSlug(colleges.data[0]?.slug ?? "");
  }, [collegeSlug, colleges.data]);

  const isPlatformAdmin = auth.data?.role === "admin";
  const access = trpc.campus.staffAccess.useQuery(
    { collegeSlug },
    { enabled: !!auth.data && !!collegeSlug }
  );
  const authorized = !!access.data;

  const queue = trpc.campus.staffList.useQuery(
    {
      collegeSlug,
      search: search.trim() || undefined,
      status:
        statusFilter === "all" ? undefined : (statusFilter as IssueStatus),
      category:
        categoryFilter === "all"
          ? undefined
          : (categoryFilter as IssueCategory),
      priority:
        priorityFilter === "all"
          ? undefined
          : (priorityFilter as IssuePriority),
    },
    { enabled: authorized, refetchInterval: 20000 }
  );
  const stats = trpc.campus.analytics.useQuery(
    { collegeSlug },
    { enabled: authorized, refetchInterval: 30000 }
  );
  const detail = trpc.campus.staffDetail.useQuery(
    { collegeSlug, id: selectedId },
    { enabled: authorized && !!selectedId }
  );
  const members = trpc.campus.staffMembers.useQuery(
    { collegeSlug },
    { enabled: authorized && access.data?.role === "manager" }
  );

  useEffect(() => {
    const rows = queue.data ?? [];
    if (!rows.length) {
      setSelectedId("");
      return;
    }
    if (!selectedId || !rows.some(r => r.id === selectedId))
      setSelectedId(rows[0].id);
  }, [queue.data, selectedId]);

  const create = trpc.campus.createCollege.useMutation({
    onSuccess: async c => {
      toast.success("College workspace created.");
      setCollegeSlug(c.slug);
      setName("");
      setSlug("");
      await utils.campus.colleges.invalidate();
    },
    onError: e => toast.error(e.message),
  });

  const invite = trpc.campus.addStaff.useMutation({
    onSuccess: async () => {
      toast.success("Staff access granted for that email.");
      await utils.campus.staffMembers.invalidate({ collegeSlug });
    },
    onError: e => toast.error(e.message),
  });

  const update = trpc.campus.staffUpdate.useMutation({
    onSuccess: async () => {
      toast.success("Report updated.");
      await Promise.all([
        utils.campus.staffList.invalidate({ collegeSlug }),
        utils.campus.analytics.invalidate({ collegeSlug }),
        utils.campus.staffDetail.invalidate({ collegeSlug, id: selectedId }),
      ]);
    },
    onError: e => toast.error(e.message),
  });

  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => {
      setAuthToken(null);
      utils.auth.me.setData(undefined, null);
      void auth.refetch();
    },
  });

  if (auth.isPending)
    return (
      <main className="gate-page">
        <span className="spinner" /> Checking access…
      </main>
    );

  if (!auth.data) {
    return (
      <StaffGate
        onSignedIn={async () => {
          await utils.auth.me.invalidate();
          await auth.refetch();
        }}
      />
    );
  }

  return (
    <div className="staff-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <aside className="staff-sidebar" aria-label="Workspace sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <MapPin size={18} />
            <Check size={10} />
          </span>
          <span>
            Campus<span className="brand-accent">Fix</span>
          </span>
        </Link>
        <div className="sidebar-label">COLLEGE WORKSPACE</div>
        <div className="sidebar-bottom">
          <div className="admin-chip">
            <span className="admin-avatar">
              {(auth.data.name || "S")[0].toUpperCase()}
            </span>
            <span>
              <strong>{auth.data.name || "Staff"}</strong>
              <small>{access.data?.role || "Signed in"}</small>
            </span>
          </div>
          <button className="sidebar-signout" onClick={() => logout.mutate()}>
            <LogOut size={15} /> Sign out
          </button>
          <Link href="/" className="sidebar-student-link">
            ← Student reporting site
          </Link>
        </div>
      </aside>
      <main className="staff-main" id="main-content" tabIndex={-1}>
        <div className="staff-topline">
          <div>
            <span className="eyebrow">
              CAMPUS OPERATIONS · TENANT-ISOLATED WORKSPACE
            </span>
            <h1>{access.data?.college.name || "College workspace"}</h1>
            <p>Reports and analytics are scoped to the selected college.</p>
          </div>
          <span className="secure-label">
            <ShieldCheck size={15} /> Membership protected
          </span>
        </div>
        {colleges.data?.length ? (
          <div className="workspace-select">
            <GraduationCap size={17} /> College workspace{" "}
            <CollegePicker
              colleges={colleges.data ?? []}
              value={collegeSlug}
              onChange={selectedSlug => {
                setCollegeSlug(selectedSlug);
                setSelectedId("");
                history.replaceState(
                  null,
                  "",
                  `/staff?college=${encodeURIComponent(selectedSlug)}`
                );
              }}
              ariaLabel="Select staff college workspace"
            />
          </div>
        ) : null}
        {!authorized && isPlatformAdmin && (
          <section className="onboard-card">
            <div className="eyebrow">PLATFORM ADMIN · ONBOARDING</div>
            <h2>Create a college workspace</h2>
            <p>
              Each college shares the app and database but its reports and staff
              access are logically isolated.
            </p>
            <form
              className="onboard-form"
              onSubmit={e => {
                e.preventDefault();
                create.mutate({ name, slug });
              }}
            >
              <input
                required
                minLength={2}
                maxLength={180}
                placeholder="College name"
                value={name}
                onChange={e => setName(e.target.value)}
              />
              <input
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                placeholder="college-slug"
                value={slug}
                onChange={e =>
                  setSlug(
                    e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")
                  )
                }
              />
              <button
                className="button button-primary"
                disabled={create.isPending}
              >
                Create workspace
              </button>
            </form>
          </section>
        )}
        {!authorized && !(isPlatformAdmin && !colleges.data?.length) && (
          <section className="onboard-card">
            <h2>Staff access required</h2>
            <p>
              This account is not assigned to this college. Ask its workspace
              manager to authorize the email address you use to sign in.
            </p>
          </section>
        )}
        {authorized && (
          <>
            <StaffMetrics stats={stats.data} />
            {access.data?.role === "manager" && (
              <StaffInviteCard
                members={members.data}
                pending={invite.isPending}
                onInvite={email => invite.mutate({ collegeSlug, email })}
              />
            )}
            <section className="queue-section">
              <div className="queue-header">
                <div>
                  <div className="eyebrow">COLLEGE REPORT INBOX</div>
                  <h2>Issue queue</h2>
                  <p>
                    Update status, estimated resolution, team, and
                    student-visible notes.
                  </p>
                </div>
                <label className="sr-only" htmlFor="staff-queue-search">
                  Search reports
                </label>
                <input
                  id="staff-queue-search"
                  className="queue-search-input"
                  placeholder="Search reports"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <div className="queue-filters">
                <label className="filter-select">
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                  >
                    <option value="all">All statuses</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </label>
                <label className="filter-select">
                  <select
                    aria-label="Filter by category"
                    value={categoryFilter}
                    onChange={e => setCategoryFilter(e.target.value)}
                  >
                    <option value="all">All categories</option>
                    <option value="wifi">Wi-Fi & tech</option>
                    <option value="facilities">Facilities</option>
                    <option value="cleanliness">Cleanliness</option>
                    <option value="safety">Safety</option>
                    <option value="classroom">Classroom</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="filter-select">
                  <select
                    aria-label="Filter by priority"
                    value={priorityFilter}
                    onChange={e => setPriorityFilter(e.target.value)}
                  >
                    <option value="all">All priorities</option>
                    <option value="low">Low</option>
                    <option value="medium">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </label>
              </div>
              {queue.isPending ? (
                <div className="queue-empty">
                  <span className="spinner" /> Loading reports…
                </div>
              ) : !queue.data?.length ? (
                <div className="queue-empty">
                  <h3>No matching reports</h3>
                  <p>Reports submitted to this college will appear here.</p>
                </div>
              ) : (
                <div className="queue-layout">
                  <div
                    className="issue-list"
                    role="region"
                    aria-label="Issue queue"
                    onKeyDown={e => {
                      if (
                        !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
                      ) {
                        return;
                      }
                      const items = Array.from(
                        e.currentTarget.querySelectorAll<HTMLButtonElement>(
                          ".issue-row"
                        )
                      );
                      if (!items.length) return;
                      e.preventDefault();
                      const currentIdx = items.indexOf(
                        document.activeElement as HTMLButtonElement
                      );
                      const nextIdx =
                        e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? items.length - 1
                            : e.key === "ArrowDown"
                              ? currentIdx < 0
                                ? 0
                                : (currentIdx + 1) % items.length
                              : currentIdx < 0
                                ? items.length - 1
                                : (currentIdx - 1 + items.length) %
                                  items.length;
                      items[nextIdx]?.focus();
                      const nextRow = queue.data?.[nextIdx];
                      if (nextRow) setSelectedId(nextRow.id);
                    }}
                  >
                    {queue.data.map(row => (
                      <button
                        type="button"
                        key={row.id}
                        aria-current={row.id === selectedId ? "true" : undefined}
                        className={`issue-row ${row.id === selectedId ? "issue-row-active" : ""}`}
                        onClick={() => setSelectedId(row.id)}
                      >
                        <span className="issue-row-icon">
                          <Wrench size={15} />
                        </span>
                        <span className="issue-row-main">
                          <span className="issue-row-head">
                            <strong>
                              {ISSUE_CATEGORY_LABELS[row.category] ||
                                row.category}
                            </strong>
                            <span
                              className={`status-pill status-${row.status}`}
                            >
                              {ISSUE_STATUS_LABELS[row.status]}
                            </span>
                          </span>
                          <span className="issue-row-location">
                            <MapPin size={13} />
                            {row.location}
                          </span>
                          <span className="issue-row-preview">
                            {row.description}
                          </span>
                          <span className="issue-row-bottom">
                            {formatCampusDate(row.createdAt)}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <StaffIssueDetail
                    issue={detail.data?.issue}
                    updates={detail.data?.updates}
                    saving={update.isPending}
                    onSave={payload =>
                      update.mutate({ collegeSlug, ...payload })
                    }
                  />
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
