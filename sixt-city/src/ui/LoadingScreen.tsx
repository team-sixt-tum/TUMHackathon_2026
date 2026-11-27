import React from 'react';
import { Car, Compass, Play } from 'lucide-react';

interface LoadingScreenProps {
  ready: boolean;
  onStart: () => void;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({ ready, onStart }) => {
  return (
    <div className="splash-overlay">
      <div className="splash-card">
        <div className="splash-badge-row">
          <span className="sixt-logo-hero">SIXT</span>
          <span className="splash-tag">HACKATHON EDITION</span>
        </div>

        <h1 className="splash-title">SIXT CITY</h1>
        <p className="splash-subtitle">
          Explore golden-hour Miami Beach, discover the SIXT premium fleet, test-drive with real physics, and book your favorite ride.
        </p>

        <div className="splash-highlights">
          <div className="splash-highlight-item">
            <Compass size={18} color="#ff5f00" />
            <div>
              <strong>Explore On Foot</strong>
              <span>WASD + Mouse • Walk right up to any car</span>
            </div>
          </div>
          <div className="splash-highlight-item">
            <Car size={18} color="#ff5f00" />
            <div>
              <strong>Real Physics Driving</strong>
              <span>Press E to drive • Space to drift • C for camera</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="splash-start-btn"
          disabled={!ready}
          onClick={onStart}
        >
          {ready ? (
            <>
              <Play size={18} fill="currentColor" />
              <span>Enter SIXT City</span>
            </>
          ) : (
            <span>Loading 3D SIXT Fleet & Miami Beach...</span>
          )}
        </button>
      </div>
    </div>
  );
};
