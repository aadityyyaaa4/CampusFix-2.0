// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CollegePicker from "./CollegePicker";
import FlowSteps from "./FlowSteps";
import StaffGate from "./staff/StaffGate";
import StaffIssueDetail from "./staff/StaffIssueDetail";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CollegePicker accessibility & filtering", () => {
  const colleges = [
    { id: 1, name: "COEP Technological University", slug: "coep-6006" },
    { id: 2, name: "Pune Institute of Computer Technology", slug: "pict-6271" },
    { id: 3, name: "VIT Pune", slug: "vit-6273" },
  ];

  it("opens listbox, filters colleges, supports Escape, and notifies selection", () => {
    const onChange = vi.fn();
    render(
      <CollegePicker
        colleges={colleges}
        value="coep-6006"
        onChange={onChange}
        id="college-picker-test"
      />
    );

    const trigger = screen.getByRole("button", { name: "Choose a college" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const search = screen.getByLabelText("Search colleges");
    fireEvent.change(search, { target: { value: "Computer" } });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain(
      "Pune Institute of Computer Technology"
    );

    fireEvent.click(options[0]!);
    expect(onChange).toHaveBeenCalledWith("pict-6271");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("navigates options with ArrowDown and closes on Escape", () => {
    render(
      <CollegePicker
        colleges={colleges}
        value="coep-6006"
        onChange={vi.fn()}
      />
    );
    const trigger = screen.getByRole("button", { name: "Choose a college" });
    fireEvent.click(trigger);

    const search = screen.getByLabelText("Search colleges");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    expect(document.activeElement).toBe(options[0]);

    fireEvent.keyDown(options[0]!, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });
});

describe("FlowSteps lifecycle semantics", () => {
  it("exposes accessible journey state for in_progress and resolved", () => {
    const { rerender } = render(<FlowSteps status="in_progress" />);
    const img = screen.getByRole("img");
    expect(img.getAttribute("aria-label")).toContain("Reported, complete");
    expect(img.getAttribute("aria-label")).toContain("In progress, complete");
    expect(img.getAttribute("aria-label")).not.toContain("Resolved, complete");

    rerender(<FlowSteps status="resolved" />);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      "Resolved, complete"
    );
  });
});

describe("StaffGate validation", () => {
  it("shows accessible alert when setup passcodes do not match", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ oauthConfigured: false, needsSetup: true }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(<StaffGate onSignedIn={vi.fn()} />);
    const passcodeInput = await screen.findByLabelText("Create staff passcode");
    const confirmInput = await screen.findByLabelText("Confirm passcode");

    fireEvent.change(passcodeInput, { target: { value: "campus-pass-1" } });
    fireEvent.change(confirmInput, { target: { value: "different-pass" } });

    const submit = screen.getByRole("button", {
      name: /Save passcode & sign in/i,
    });
    fireEvent.submit(submit.closest("form")!);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Passcodes do not match");
  });
});

describe("StaffIssueDetail triage submission", () => {
  it("submits updated status, priority, team, estimate, and student-visible note", () => {
    const onSave = vi.fn();
    render(
      <StaffIssueDetail
        saving={false}
        onSave={onSave}
        issue={{
          id: "abc1234567",
          category: "wifi",
          location: "Academic Block 2",
          description: "No Wi-Fi signal in lecture hall 204.",
          status: "open",
          priority: "medium",
          assignedTeam: null,
          createdAt: new Date("2026-12-01T10:00:00Z"),
          resolvedAt: null,
          expectedResolutionAt: null,
        }}
        updates={[
          {
            id: 1,
            actorRole: "system",
            note: "Report received.",
            createdAt: new Date("2026-12-01T10:00:00Z"),
          },
        ]}
      />
    );

    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "in_progress" },
    });
    fireEvent.change(screen.getByLabelText("Priority"), {
      target: { value: "high" },
    });
    fireEvent.change(screen.getByLabelText("Assigned campus team"), {
      target: { value: "Network Ops" },
    });
    fireEvent.change(screen.getByLabelText("Estimated hours to resolution"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Student-visible update"), {
      target: { value: "Technician inspecting switch." },
    });

    fireEvent.click(screen.getByRole("button", { name: /Save update/i }));

    expect(onSave).toHaveBeenCalledWith({
      id: "abc1234567",
      status: "in_progress",
      priority: "high",
      assignedTeam: "Network Ops",
      estimateHours: 12,
      note: "Technician inspecting switch.",
    });
  });
});
