import { FormEvent, useState } from "react";

type StaffMemberRow = {
  email: string;
  role: "manager" | "staff";
};

export default function StaffInviteCard({
  members,
  pending,
  onInvite,
}: {
  members?: StaffMemberRow[];
  pending: boolean;
  onInvite: (email: string) => void;
}) {
  const [inviteEmail, setInviteEmail] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = inviteEmail.trim();
    if (!trimmed) return;
    onInvite(trimmed);
    setInviteEmail("");
  }

  return (
    <section className="invite-card">
      <div>
        <span className="eyebrow">WORKSPACE ACCESS</span>
        <h2>Invite college staff</h2>
        <p>
          Access is granted to this email; the person signs in through CampusFix
          authentication.
        </p>
      </div>
      <form onSubmit={handleSubmit}>
        <input
          type="email"
          required
          placeholder="staff@college.edu"
          value={inviteEmail}
          onChange={e => setInviteEmail(e.target.value)}
        />
        <button className="button button-primary" disabled={pending}>
          Authorize email
        </button>
      </form>
      <div className="staff-email-list">
        {members?.map(m => (
          <div className="staff-email-item" key={m.email}>
            <span className="staff-email-address">{m.email}</span>
            <span className="staff-email-role">{m.role}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
