import React from 'react';
import { ShieldCheck } from 'lucide-react';

/**
 * While the insurance gates stand on the road the picture gets cinema bars and a short hint: the
 * choice itself lives in the world (see InsuranceGates), this only says how to make it.
 */
export const InsuranceGateHint: React.FC = () => (
  <div className="ins-gate-hint" aria-live="polite">
    <div className="ins-gate-bar top" />
    <div className="ins-gate-bar bottom" />
    <div className="ins-gate-vignette" />
    <div className="ins-gate-tip">
      <ShieldCheck size={16} />
      <span className="ins-gate-tip-title">CHOOSE YOUR PROTECTION</span>
      <span className="ins-gate-tip-sep" />
      <span>
        steer through a gate <i>or</i> press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>
      </span>
      <span className="ins-gate-tip-sep" />
      <span>
        <kbd>X</kbd> skip
      </span>
    </div>
  </div>
);
