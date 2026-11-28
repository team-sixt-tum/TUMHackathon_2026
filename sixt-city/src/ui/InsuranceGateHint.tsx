import React from 'react';

interface InsuranceGateHintProps {
  /** what this drive cost, one line: "3 crashes · damage €15.470 · you pay €15.470 today" */
  summary: string | null;
}

/**
 * While the insurance cards hover in the view this replaces the level card at the top: the task,
 * the facts of the drive and the keys, in the same glass as the level card.
 */
export const InsuranceGateHint: React.FC<InsuranceGateHintProps> = ({ summary }) => (
  <div className="fx-level-hud single insurance ins-task" aria-live="polite">
    <div className="fx-level-step active">
      <div className="fx-level-eyebrow">
        <span className="fx-level-tag">
          <span className="fx-dot insurance" />
          INSURANCE POINT
        </span>
      </div>
      <div className="fx-level-title">CHOOSE YOUR PROTECTION</div>
      {summary && <div className="fx-level-sub ins-task-facts">{summary}</div>}
      <div className="fx-level-sub ins-task-keys">
        <kbd>←</kbd> <kbd>→</kbd> choose <i>·</i> <kbd>Enter</kbd> confirm <i>·</i> <kbd>X</kbd> skip
      </div>
    </div>
  </div>
);
