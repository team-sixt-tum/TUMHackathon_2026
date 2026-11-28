import React from 'react';
import { RADIO_TRACKS } from '../config/radioConfig';

interface RadioWheelProps {
  /** Highlighted slot */
  selected: number;
  /** Song that is loaded right now */
  playingIndex: number;
  radioOn: boolean;
}

/** Two-letter badge for a song slot, e.g. "Sexy Magic" -> "SM" */
function monogram(title: string): string {
  const words = title.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '♪';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * In-car radio wheel: one slot per song in RADIO_TRACKS, laid out on a circle
 * starting at the top. Arrow keys move the highlight (handled in GameEngine).
 */
export const RadioWheel: React.FC<RadioWheelProps> = ({ selected, playingIndex, radioOn }) => {
  const count = RADIO_TRACKS.length;
  if (count === 0) return null;
  const current = RADIO_TRACKS[selected] ?? RADIO_TRACKS[0];
  const radius = 170;

  return (
    <div className="radio-wheel-backdrop" role="dialog" aria-label="Radio">
      <div className="radio-wheel">
        <div className="radio-wheel-ring" />
        {RADIO_TRACKS.map((track, i) => {
          const angle = -Math.PI / 2 + (i / count) * Math.PI * 2;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          const isSelected = i === selected;
          const isPlaying = radioOn && i === playingIndex;
          return (
            <div
              key={track.url}
              className={`radio-slot${isSelected ? ' selected' : ''}${isPlaying ? ' playing' : ''}`}
              style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
              title={`${track.title} — ${track.artist}`}
            >
              <span className="radio-slot-number">{i + 1}</span>
              <span className="radio-slot-mono">{monogram(track.title)}</span>
            </div>
          );
        })}
        <div className="radio-wheel-center">
          <div className="radio-wheel-label">SIXT FM · {selected + 1}/{count}</div>
          <div className="radio-wheel-title">{current.title}</div>
          <div className="radio-wheel-artist">{current.artist}</div>
          <div className="radio-wheel-hint">
            <kbd>←</kbd>
            <kbd>→</kbd> Change song · <kbd>R</kbd> Close
          </div>
        </div>
      </div>
    </div>
  );
};
