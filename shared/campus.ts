import { z } from "zod";

export const ISSUE_CATEGORIES = [
  "wifi",
  "facilities",
  "cleanliness",
  "safety",
  "classroom",
  "other",
] as const;

export const ISSUE_URGENCIES = ["low", "medium", "high"] as const;
export const ISSUE_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const ISSUE_STATUSES = ["open", "in_progress", "resolved"] as const;

export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];
export type IssueUrgency = (typeof ISSUE_URGENCIES)[number];
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export type IssueActor = "student" | "staff" | "system";

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  wifi: "Wi-Fi & tech",
  facilities: "Facilities",
  cleanliness: "Cleanliness",
  safety: "Safety",
  classroom: "Classroom",
  other: "Other",
};

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
};

export const ISSUE_URGENCY_OPTIONS: ReadonlyArray<{
  value: IssueUrgency;
  label: string;
}> = [
  { value: "low", label: "Low — can wait" },
  { value: "medium", label: "Normal — soon" },
  { value: "high", label: "High — needs attention" },
];

export const ISSUE_PRIORITY_LABELS: Record<IssuePriority, string> = {
  low: "Low",
  medium: "Normal",
  high: "High",
  urgent: "Urgent",
};

/** Strip ASCII control characters (except newlines/tabs) from user-supplied text. */
export function sanitizePlainText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

export function cleanTextSchema(min: number, max: number) {
  return z
    .string()
    .transform(sanitizePlainText)
    .pipe(z.string().min(min).max(max));
}

export const TRACKING_ID_REGEX = /^[A-Za-z0-9_-]{8,32}$/;

export function formatCampusDate(value: Date | string): string {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function formatResolutionDuration(
  createdAt: Date | string,
  resolvedAt: Date | string
): string {
  const hours =
    (new Date(resolvedAt).getTime() - new Date(createdAt).getTime()) /
    3_600_000;
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))} minutes`;
  }
  if (hours < 48) {
    return `${hours.toFixed(1)} hours`;
  }
  return `${(hours / 24).toFixed(1)} days`;
}
