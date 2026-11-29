import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Check, X } from 'lucide-react';
import { HACKATUM_LOGO_URL } from '../branding/logos';
import type { WardrobeFocus } from '../camera/CameraController';
import { SixtLogo } from './SixtLogo';
import { findMerch, MERCH_CATALOG, MerchItem, WARDROBE_SLOTS, WardrobeSlot } from '../wardrobe/wardrobeCatalog';
import { wardrobeStore } from '../wardrobe/wardrobeStore';

interface WardrobePanelProps {
  isMobile?: boolean;
  /** the fitting-room camera frames the part of the body the open category dresses */
  onFocus: (focus: WardrobeFocus) => void;
  onClose: () => void;
}

const SLOT_FOCUS: Record<WardrobeSlot, WardrobeFocus> = {
  cap: 'head',
  shades: 'head',
  chain: 'torso',
  hoodie: 'torso',
  socks: 'feet',
};

/** Small drawing of an item in its own colours (also used, in white, for the category tabs) */
const MerchIcon: React.FC<{ slot: WardrobeSlot; color: string; accent: string; none?: boolean }> = ({
  slot,
  color,
  accent,
  none,
}) => {
  if (none) {
    return (
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="12" fill="none" stroke="currentColor" strokeWidth="1.6" opacity="0.5" />
        <path d="M15.5 32.5 32.5 15.5" stroke="currentColor" strokeWidth="1.6" opacity="0.5" />
      </svg>
    );
  }
  const edge = 'rgba(255,255,255,0.28)';
  switch (slot) {
    case 'cap':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path d="M8 29c0-10 7-17 16-17s14 6 15 15z" fill={color} stroke={edge} />
          <path d="M22 27.6 44 30c1.6.3 1.6 2.4 0 2.8-7 1.4-15 .2-22-2.2z" fill={color} stroke={edge} />
          <rect x="17" y="19" width="12" height="4" rx="1" fill={accent} />
          <circle cx="24" cy="12" r="1.4" fill={accent} />
        </svg>
      );
    case 'hoodie':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M17 9c2-2.5 12-2.5 14 0l8 4 5 15-5.5 2-2.5-6v16H12V24l-2.5 6L4 28l5-15z"
            fill={color}
            stroke={edge}
            strokeLinejoin="round"
          />
          <path d="M17 9c1 5 4 7.5 7 7.5S30 14 31 9" fill="none" stroke="rgba(0,0,0,0.28)" strokeWidth="1.4" />
          <path d="M21.5 16v7M26.5 16v6" stroke={accent} strokeWidth="1.2" strokeLinecap="round" />
          <rect x="18" y="26" width="12" height="3.2" rx="1" fill={accent} />
        </svg>
      );
    case 'shades':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path d="M4 20h40" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
          <rect x="6" y="19" width="15" height="11" rx="4.5" fill={accent} stroke={color} strokeWidth="1.8" />
          <rect x="27" y="19" width="15" height="11" rx="4.5" fill={accent} stroke={color} strokeWidth="1.8" />
          <path d="M9.5 22.5 13 21" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M30.5 22.5 34 21" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    case 'chain':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M10 9c0 16 6 25 14 25s14-9 14-25"
            fill="none"
            stroke={color}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="1.2 4.2"
          />
          {accent !== color && <path d="M24 34l4.5 2.6v5.2L24 44.4l-4.5-2.6v-5.2z" fill={accent} stroke={color} strokeWidth="1.4" />}
        </svg>
      );
    case 'socks':
      return (
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path
            d="M17 5h13v20l8 8c3 3 2.5 8-2 9.5-3 1-6 .2-8.5-2L17 31z"
            fill={color}
            stroke={edge}
            strokeLinejoin="round"
          />
          <path d="M17 10h13M17 14.5h13" stroke={accent} strokeWidth="2.4" />
        </svg>
      );
  }
};

/**
 * Fitting room of the SIXT x hackaTUM store: a glass sheet beside the character, who stands in
 * front of the pavilion and wears every pick at once. Categories across the top, the merch below.
 */
export const WardrobePanel: React.FC<WardrobePanelProps> = ({ isMobile = false, onFocus, onClose }) => {
  const outfit = useSyncExternalStore(wardrobeStore.subscribe, wardrobeStore.getOutfit);
  const [slot, setSlot] = useState<WardrobeSlot>('cap');
  const items = MERCH_CATALOG[slot];

  useEffect(() => {
    onFocus(SLOT_FOCUS[slot]);
  }, [slot, onFocus]);

  // ← → category, ↑ ↓ item (worn straight away); closing keys are handled by the engine
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const slotIndex = WARDROBE_SLOTS.findIndex((s) => s.slot === slot);
      const step = (delta: number, count: number, from: number) => (((from + delta) % count) + count) % count;
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        setSlot(WARDROBE_SLOTS[step(e.code === 'ArrowRight' ? 1 : -1, WARDROBE_SLOTS.length, slotIndex)].slot);
      } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
        const current = items.findIndex((item) => item.id === outfit[slot]);
        wardrobeStore.equip(slot, items[step(e.code === 'ArrowDown' ? 1 : -1, items.length, Math.max(0, current))].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [slot, items, outfit]);

  const worn = (s: WardrobeSlot): MerchItem => findMerch(s, outfit[s]);

  return (
    <aside className={`wardrobe${isMobile ? ' mobile' : ''}`} role="dialog" aria-label="Swag store">
      <header className="wardrobe-head">
        <div>
          <div className="wardrobe-kicker">
            <span className="fx-dot accent" />
            <SixtLogo height={14} />
            <span>×</span>
            <img src={HACKATUM_LOGO_URL} alt="hackaTUM" draggable={false} />
          </div>
          <h2 className="wardrobe-title">Swag Store</h2>
        </div>
        <button type="button" className="wardrobe-close" aria-label="Leave the store" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      <nav className="wardrobe-tabs" role="tablist">
        {WARDROBE_SLOTS.map(({ slot: s, label }) => {
          const item = worn(s);
          return (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={s === slot}
              className={`wardrobe-tab${s === slot ? ' active' : ''}`}
              onClick={() => setSlot(s)}
            >
              <span className="wardrobe-tab-icon">
                <MerchIcon slot={s} color="currentColor" accent="rgba(0,0,0,0.35)" />
                {item.id !== 'none' && <i style={{ background: item.color }} />}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="wardrobe-grid" role="tabpanel">
        {items.map((item) => {
          const selected = outfit[slot] === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`wardrobe-item${selected ? ' selected' : ''}`}
              aria-pressed={selected}
              onClick={() => wardrobeStore.equip(slot, item.id)}
            >
              <span className="wardrobe-item-art">
                <MerchIcon slot={slot} color={item.color} accent={item.accent} none={item.id === 'none'} />
              </span>
              <span className="wardrobe-item-name">{item.name}</span>
              <span className={`wardrobe-item-brand${item.brand === 'hackaTUM' ? ' tum' : ''}`}>
                {item.id === 'none' ? 'Take off' : item.brand ?? 'Store pick'}
              </span>
              {selected && (
                <span className="wardrobe-item-check">
                  <Check size={11} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <footer className="wardrobe-foot">
        {isMobile ? (
          <span className="wardrobe-hint">Drag the view to turn around</span>
        ) : (
          <span className="wardrobe-hint">
            <kbd>←</kbd>
            <kbd>→</kbd> Category · <kbd>↑</kbd>
            <kbd>↓</kbd> Item · Drag: turn
          </span>
        )}
        <button type="button" className="wardrobe-done" onClick={onClose}>
          {!isMobile && <kbd>E</kbd>}
          Done
        </button>
      </footer>
    </aside>
  );
};
