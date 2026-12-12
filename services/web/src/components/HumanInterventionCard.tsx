"use client";

import type { TaskStatus } from "@ai-browser/contracts";
import Link from "next/link";
import { useState } from "react";
import { getHumanInterventionActions } from "@/lib/ui-helpers";

export interface HumanInterventionCardProps {
  status: TaskStatus;
  chromeId: string;
  busy?: boolean;
  showChromeLink?: boolean;
  onResume: (note?: string) => Promise<void> | void;
  onApprove: (note?: string) => Promise<void> | void;
  onReject: (note?: string) => Promise<void> | void;
}

export function HumanInterventionCard({
  status,
  chromeId,
  busy = false,
  showChromeLink = false,
  onResume,
  onApprove,
  onReject,
}: HumanInterventionCardProps) {
  const [note, setNote] = useState("");
  const { showResume, showApproveReject } = getHumanInterventionActions(status);

  if (!showResume && !showApproveReject) {
    return null;
  }

  const trimmedNote = note.trim() || undefined;

  async function runAndClear(action: (n?: string) => Promise<void> | void) {
    await action(trimmedNote);
    setNote("");
  }

  return (
    <div className="card card-alert-warn animate-enter" style={{ marginBottom: 14, padding: 16 }}>
      <div style={{ marginBottom: 10 }}>
        <strong>
          {showResume
            ? "Waiting for Manual Action (Login / Verification)"
            : "Sensitive Action Awaiting Approval"}
        </strong>
        <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
          {showResume
            ? "Complete login, CAPTCHA, or MFA in the remote desktop, optionally add context for the AI, then click Resume."
            : "Inspect the latest screenshot or remote desktop before approving or rejecting the sensitive step."}
        </p>
      </div>

      <div style={{ marginBottom: 10 }}>
        <input
          className="input"
          placeholder="Operator note for AI (optional, e.g. 'Logged in as admin, continue export')..."
          value={note}
          maxLength={500}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="row">
        {showChromeLink && (
          <Link href={`/chromes/${chromeId}`} className="btn secondary sm">
            Open Remote Desktop
          </Link>
        )}
        {showResume ? (
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void runAndClear(onResume)}
          >
            Resume AI
          </button>
        ) : (
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void runAndClear(onApprove)}
          >
            Approve
          </button>
        )}
        <button
          type="button"
          className="btn danger sm"
          disabled={busy}
          onClick={() => void runAndClear(onReject)}
        >
          {showResume ? "Abort" : "Reject"}
        </button>
      </div>
    </div>
  );
}
