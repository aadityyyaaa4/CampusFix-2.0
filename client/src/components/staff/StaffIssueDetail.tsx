import { FormEvent, useEffect, useState } from "react";
import { ArrowRight, MapPin, ShieldCheck } from "lucide-react";
import {
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_LABELS,
  formatCampusDate,
  type IssueCategory,
  type IssuePriority,
  type IssueStatus,
} from "@shared/campus";
import FlowSteps from "@/components/FlowSteps";

type StaffIssue = {
  id: string;
  category: IssueCategory;
  location: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assignedTeam: string | null;
  createdAt: Date | string;
  resolvedAt: Date | string | null;
  expectedResolutionAt: Date | string | null;
};

type StaffUpdateEvent = {
  id?: number;
  actorRole: string;
  note: string;
  createdAt: Date | string;
};

export type StaffUpdatePayload = {
  id: string;
  status: IssueStatus;
  priority: IssuePriority;
  assignedTeam: string | null;
  note?: string;
  estimateHours: number | null;
};

export default function StaffIssueDetail({
  issue,
  updates,
  saving,
  onSave,
}: {
  issue?: StaffIssue;
  updates?: StaffUpdateEvent[];
  saving: boolean;
  onSave: (payload: StaffUpdatePayload) => void;
}) {
  const [status, setStatus] = useState<IssueStatus>("open");
  const [priority, setPriority] = useState<IssuePriority>("medium");
  const [team, setTeam] = useState("");
  const [note, setNote] = useState("");
  const [estimate, setEstimate] = useState("");

  useEffect(() => {
    if (!issue) return;
    setStatus(issue.status);
    setPriority(issue.priority);
    setTeam(issue.assignedTeam ?? "");
    setNote("");
    setEstimate(
      issue.expectedResolutionAt
        ? String(
            Math.max(
              1,
              Math.ceil(
                (new Date(issue.expectedResolutionAt).getTime() - Date.now()) /
                  3_600_000
              )
            )
          )
        : ""
    );
  }, [
    issue?.id,
    issue?.status,
    issue?.priority,
    issue?.assignedTeam,
    issue?.expectedResolutionAt,
  ]);

  if (!issue) {
    return (
      <aside className="issue-detail-panel">
        <div className="detail-empty">
          <h3>Select a report</h3>
        </div>
      </aside>
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!issue) return;
    onSave({
      id: issue.id,
      status,
      priority,
      assignedTeam: team.trim() || null,
      note: note.trim() || undefined,
      estimateHours: estimate ? Number(estimate) : null,
    });
  }

  return (
    <aside className="issue-detail-panel">
      <div className="detail-top">
        <div>
          <span className="eyebrow">REPORT DETAILS</span>
          <h3>{ISSUE_CATEGORY_LABELS[issue.category] ?? issue.category}</h3>
        </div>
        <span className={`status-pill status-${issue.status}`}>
          {ISSUE_STATUS_LABELS[issue.status]}
        </span>
      </div>
      <div className="detail-location">
        <MapPin size={15} />
        <strong>{issue.location}</strong>
      </div>
      <p className="detail-description">{issue.description}</p>
      <div className="detail-meta">
        <span>Submitted</span>
        <span>{formatCampusDate(issue.createdAt)}</span>
      </div>
      <FlowSteps status={issue.status} />
      <div className="detail-meta">
        <span>Estimated resolution</span>
        <strong>
          {issue.expectedResolutionAt
            ? formatCampusDate(issue.expectedResolutionAt)
            : "Not set"}
        </strong>
      </div>
      <div className="detail-meta">
        <span>Actual time to resolve</span>
        <strong>
          {issue.resolvedAt
            ? `${((new Date(issue.resolvedAt).getTime() - new Date(issue.createdAt).getTime()) / 3_600_000).toFixed(1)} hours`
            : "Pending resolution"}
        </strong>
      </div>
      <form className="update-form" onSubmit={handleSubmit}>
        <div className="update-form-title">
          <h4>Update report</h4>
          <span>
            <ShieldCheck size={13} /> College staff
          </span>
        </div>
        <label>
          Status
          <select
            value={status}
            onChange={e => setStatus(e.target.value as IssueStatus)}
          >
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
          </select>
        </label>
        <label>
          Priority
          <select
            value={priority}
            onChange={e => setPriority(e.target.value as IssuePriority)}
          >
            <option value="low">Low</option>
            <option value="medium">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </label>
        <label>
          Estimated hours to resolution
          <input
            type="number"
            min="1"
            max="720"
            placeholder="e.g. 24"
            value={estimate}
            onChange={e => setEstimate(e.target.value)}
          />
        </label>
        <label>
          Assigned campus team
          <input
            value={team}
            onChange={e => setTeam(e.target.value)}
            placeholder="Facilities"
          />
        </label>
        <label>
          Student-visible update
          <textarea
            rows={3}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Share progress or resolution details"
          />
        </label>
        <button
          className="button button-primary update-submit"
          disabled={saving}
        >
          {saving ? "Saving…" : "Save update"}
          <ArrowRight size={14} />
        </button>
      </form>
      <div className="detail-history">
        <h4>Activity history</h4>
        {updates
          ?.slice()
          .reverse()
          .slice(0, 5)
          .map((event, i) => (
            <div className="detail-event" key={event.id ?? i}>
              <span className="detail-event-dot" />
              <div>
                <strong>
                  {event.actorRole === "staff"
                    ? "College team"
                    : event.actorRole}
                </strong>
                <p>{event.note}</p>
                <time>{formatCampusDate(event.createdAt)}</time>
              </div>
            </div>
          ))}
      </div>
    </aside>
  );
}
