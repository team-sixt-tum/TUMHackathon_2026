import React from 'react';
import { ShieldCheck } from 'lucide-react';

/** Where the choice is made while the insurance cards hover above the road (see InsuranceGates) */
export const InsuranceGateHint: React.FC = () => (
  <div className="ins-gate-hint" aria-live="polite">
    <div className="ins-gate-tip">
      <ShieldCheck size={16} />
      <span className="ins-gate-tip-title">PROTECTION</span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>←</kbd> <kbd>→</kbd> or <kbd>A</kbd> <kbd>D</kbd> choose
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
