import React from 'react';
import { ShieldCheck } from 'lucide-react';

interface InsuranceGateHintProps {
  /** what this drive would have cost (one line), shown above the key hints */
  summary: string | null;
}

/** Where the choice is made while the insurance cards hover above the road (see InsuranceGates) */
export const InsuranceGateHint: React.FC<InsuranceGateHintProps> = ({ summary }) => (
  <div className="ins-gate-hint" aria-live="polite">
    {summary && <div className="ins-gate-summary">{summary}</div>}
    <div className="ins-gate-tip">
      <ShieldCheck size={16} />
      <span className="ins-gate-tip-title">PROTECTION</span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>←</kbd> <kbd>→</kbd> choose
      </span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>I</kbd> details
      </span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>Enter</kbd> confirm
      </span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>X</kbd> skip
      </span>
    </div>
  </div>
);
