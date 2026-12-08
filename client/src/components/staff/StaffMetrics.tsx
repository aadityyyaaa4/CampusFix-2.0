import { Clock3 } from "lucide-react";

type AnalyticsSummary = {
  open: number;
  inProgress: number;
  resolved: number;
  averageResolutionHours: number | null;
};

export default function StaffMetrics({
  stats,
}: {
  stats?: AnalyticsSummary;
}) {
  return (
    <section className="metric-grid">
      <div className="metric-card">
        <div className="metric-caption">OPEN REPORTS</div>
        <strong>{stats?.open ?? "—"}</strong>
        <small>Awaiting action</small>
      </div>
      <div className="metric-card">
        <div className="metric-caption">IN PROGRESS</div>
        <strong>{stats?.inProgress ?? "—"}</strong>
        <small>Work underway</small>
      </div>
      <div className="metric-card">
        <div className="metric-caption">RESOLVED</div>
        <strong>{stats?.resolved ?? "—"}</strong>
        <small>Closed reports</small>
      </div>
      <div className="metric-card">
        <div className="metric-caption">
          AVG. RESOLUTION <Clock3 size={14} />
        </div>
        <strong>
          {stats?.averageResolutionHours == null
            ? "—"
            : `${stats.averageResolutionHours}h`}
        </strong>
        <small>From submission to resolution</small>
      </div>
    </section>
  );
}
