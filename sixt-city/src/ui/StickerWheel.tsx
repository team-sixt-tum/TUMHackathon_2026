import React from 'react';
import { STICKER_CATALOG } from '../config/stickerConfig';

interface StickerWheelProps {
  /** Highlighted sticker index in STICKER_CATALOG */
  selected: number;
  /** Name of the surface the laser points at (e.g. "Hauswand", "BMW M4 Competition") */
  targetLabel: string | null;
  /** false: the sticker does not fit where the laser points (red), null: nothing analysed yet */
  fits: boolean | null;
  isMobile?: boolean;
  onSelectIndex?: (index: number) => void;
  onPlace?: () => void;
  onClose?: () => void;
}

/** stickers shown left and right of the selected one in the bottom bar */
const SIDE = 3;

/**
 * On-foot sticker menu (K). The screen centre stays free: a crosshair marks where the invisible aim ray from the
 * character's eyes points, and the 3D preview of the sticker sits right there on the surface.
 * Mouse / WASD turn and walk as usual, the preview follows. Arrow keys pick the sticker,
 * Enter sticks it, K / Esc closes the menu.
 */
export const StickerWheel: React.FC<StickerWheelProps> = ({
  selected,
  targetLabel,
  fits,
  isMobile = false,
  onSelectIndex,
  onPlace,
  onClose,
}) => {
  const count = STICKER_CATALOG.length;
  if (count === 0) return null;
  const current = STICKER_CATALOG[selected] ?? STICKER_CATALOG[0];
  const bad = fits === false;

  const strip: Array<{ index: number; offset: number }> = [];
  for (let o = -SIDE; o <= SIDE; o++) strip.push({ index: (((selected + o) % count) + count) % count, offset: o });

  return (
    <div className="sticker-aim" role="dialog" aria-label="Sticker auswählen">
      <div className={`sticker-crosshair${bad ? ' bad' : ''}`} />

      <div className="sticker-bar">
        <div className="sticker-bar-strip">
          {strip.map(({ index, offset }) => {
            const sticker = STICKER_CATALOG[index];
            return (
              <div
                key={`${offset}`}
                className={`sticker-bar-slot${offset === 0 ? ' selected' : ''}`}
                style={{ opacity: offset === 0 ? 1 : Math.max(0.25, 0.85 - Math.abs(offset) * 0.18) }}
                title={sticker.title}
                onClick={() => onSelectIndex?.(index)}
              >
                <img src={sticker.url} alt={sticker.title} draggable={false} />
              </div>
            );
          })}
        </div>
        <div className="sticker-bar-info">
          <span className="sticker-bar-count">
            SIXT STICKER · {selected + 1}/{count}
          </span>
          <span className="sticker-bar-title">{current.title}</span>
          <span className={`sticker-bar-target${bad ? ' bad' : ''}`}>
            {targetLabel
              ? bad
                ? targetLabel.includes('zu weit') || targetLabel === 'Kein Ziel'
                  ? targetLabel
                  : `${targetLabel}: kein Platz, woanders hinzielen`
                : `Ziel: ${targetLabel}`
              : 'Auf eine Fläche zielen'}
          </span>
        </div>
        {isMobile ? (
          <div className="sticker-mobile-actions">
            <button
              type="button"
              className="sticker-mob-btn"
              onClick={() => onSelectIndex?.(selected - 1)}
            >
              ◀
            </button>
            <button
              type="button"
              className={`sticker-mob-btn primary${bad ? ' disabled' : ''}`}
              onClick={() => onPlace?.()}
            >
              STICK IT
            </button>
            <button
              type="button"
              className="sticker-mob-btn"
              onClick={() => onSelectIndex?.(selected + 1)}
            >
              ▶
            </button>
            <button
              type="button"
              className="sticker-mob-btn close"
              onClick={() => onClose?.()}
            >
              ✕
            </button>
          </div>
        ) : (
          <div className="sticker-bar-hint">
            <kbd>Maus</kbd> zielen · <kbd>←</kbd>
            <kbd>→</kbd> Sticker · <kbd>Enter</kbd> Kleben · <kbd>K</kbd> Zu
          </div>
        )}
      </div>
    </div>
  );
};
