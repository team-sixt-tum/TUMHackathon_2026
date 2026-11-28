export class InputManager {
  private readonly keysDown = new Set<string>();
  private readonly virtualKeysDown = new Set<string>();
  private readonly justPressed = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private analogMoveX = 0;
  private analogMoveY = 0;
  private analogSteer: number | null = null;
  private isPointerDragging = false;
  private pointerLocked = false;
  private uiBlocked = false;
  private suppressedKeys = new Set<string>();
  private blockedKeys = new Set<string>();
  private callKeys = new Set<string>();
  private readonly targetElement: HTMLElement;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: () => void;
  private readonly onPointerLockChange: () => void;
  private readonly onBlur: () => void;

  constructor(targetElement: HTMLElement) {
    this.targetElement = targetElement;

    this.onKeyDown = (e: KeyboardEvent) => {
      if (this.uiBlocked) return;
      const code = e.code;
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      if (!e.repeat && !this.keysDown.has(code) && !this.blockedKeys.has(code) && !this.callKeys.has(code)) {
        this.justPressed.add(code);
      }
      this.keysDown.add(code);
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keysDown.delete(e.code);
    };

    this.onMouseMove = (e: MouseEvent) => {
      if (this.uiBlocked) return;
      if (this.pointerLocked || this.isPointerDragging) {
        // Clamp anomalous spikes from pointer lock transitions
        const dx = Math.max(-120, Math.min(120, e.movementX));
        const dy = Math.max(-120, Math.min(120, e.movementY));
        this.mouseDeltaX += dx;
        this.mouseDeltaY += dy;
      }
    };

    this.onMouseDown = (e: MouseEvent) => {
      if (this.uiBlocked) return;
      if (e.button === 0 || e.button === 2) {
        this.isPointerDragging = true;
      }
    };

    this.onMouseUp = () => {
      this.isPointerDragging = false;
    };

    this.onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.targetElement;
      if (!this.pointerLocked) {
        this.isPointerDragging = false;
      }
    };

    this.onBlur = () => {
      this.keysDown.clear();
      this.virtualKeysDown.clear();
      this.justPressed.clear();
      this.analogMoveX = 0;
      this.analogMoveY = 0;
      this.analogSteer = null;
      this.isPointerDragging = false;
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.targetElement.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('blur', this.onBlur);
  }

  public setUiBlocked(blocked: boolean): void {
    this.uiBlocked = blocked;
    if (blocked) {
      this.keysDown.clear();
      this.virtualKeysDown.clear();
      this.justPressed.clear();
      this.mouseDeltaX = 0;
      this.mouseDeltaY = 0;
      this.analogMoveX = 0;
      this.analogMoveY = 0;
      this.analogSteer = null;
      this.isPointerDragging = false;
      if (document.pointerLockElement === this.targetElement) {
        document.exitPointerLock();
      }
    }
  }

  public requestPointerLock(): void {
    if (this.uiBlocked) return;
    if (document.pointerLockElement !== this.targetElement && this.targetElement.requestPointerLock) {
      try {
        const res = this.targetElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock may be rejected in automated browsers; drag-to-orbit remains active.
          });
        }
      } catch {
        // Fallback to drag orbit silently
      }
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  /**
   * Hide these keys from held-key queries (isDown / isAnyDown) while an overlay uses
   * them, e.g. the radio wheel takes the arrow keys so they stop steering the car.
   * consumePress still reports them, so the overlay can read single presses.
   */
  public setSuppressedKeys(codes: string[]): void {
    this.suppressedKeys = new Set(codes);
  }

  /**
   * Completely block these keys from both held (isDown) and edge (consumePress) game queries,
   * e.g. Space while push-to-talk is active during an advisor phone call.
   */
  public setBlockedKeys(codes: string[]): void {
    for (const c of this.blockedKeys) {
      this.justPressed.delete(c);
    }
    this.blockedKeys = new Set(codes);
    for (const c of codes) {
      this.justPressed.delete(c);
    }
  }

  /**
   * Same as setBlockedKeys, but a separate set owned by the Cara phone call: while she rings
   * or is on the line, E / R answer the phone instead of leaving the car / opening the radio.
   */
  public setCallKeys(codes: string[]): void {
    for (const c of this.callKeys) {
      this.justPressed.delete(c);
    }
    this.callKeys = new Set(codes);
    for (const c of codes) {
      this.justPressed.delete(c);
    }
  }

  public isDown(code: string): boolean {
    if (this.uiBlocked || this.suppressedKeys.has(code) || this.blockedKeys.has(code) || this.callKeys.has(code)) return false;
    return this.keysDown.has(code) || this.virtualKeysDown.has(code);
  }

  public isAnyDown(codes: string[]): boolean {
    if (this.uiBlocked) return false;
    for (const c of codes) {
      if (
        (this.keysDown.has(c) || this.virtualKeysDown.has(c)) &&
        !this.suppressedKeys.has(c) &&
        !this.blockedKeys.has(c) &&
        !this.callKeys.has(c)
      ) {
        return true;
      }
    }
    return false;
  }

  public setVirtualKey(code: string, down: boolean): void {
    if (down) {
      if (this.uiBlocked) return;
      if (!this.virtualKeysDown.has(code) && !this.blockedKeys.has(code) && !this.callKeys.has(code)) {
        this.justPressed.add(code);
      }
      this.virtualKeysDown.add(code);
    } else {
      this.virtualKeysDown.delete(code);
    }
  }

  public pressVirtualKey(code: string): void {
    if (this.uiBlocked || this.blockedKeys.has(code) || this.callKeys.has(code)) return;
    this.justPressed.add(code);
  }

  public addLookDelta(dx: number, dy: number): void {
    if (this.uiBlocked) return;
    this.mouseDeltaX += Math.max(-120, Math.min(120, dx));
    this.mouseDeltaY += Math.max(-120, Math.min(120, dy));
  }

  public setAnalogMove(x: number, y: number): void {
    if (this.uiBlocked) {
      this.analogMoveX = 0;
      this.analogMoveY = 0;
      return;
    }
    this.analogMoveX = Math.max(-1, Math.min(1, x));
    this.analogMoveY = Math.max(-1, Math.min(1, y));
  }

  public getAnalogMove(): { x: number; y: number } {
    if (this.uiBlocked) return { x: 0, y: 0 };
    return { x: this.analogMoveX, y: this.analogMoveY };
  }

  public setAnalogSteer(value: number | null): void {
    if (this.uiBlocked || value === null) {
      this.analogSteer = null;
      return;
    }
    this.analogSteer = Math.max(-1, Math.min(1, value));
  }

  public getAnalogSteer(): number | null {
    if (this.uiBlocked) return null;
    return this.analogSteer;
  }

  public consumePress(code: string): boolean {
    if (this.uiBlocked || this.blockedKeys.has(code) || this.callKeys.has(code)) return false;
    if (this.justPressed.has(code)) {
      this.justPressed.delete(code);
      return true;
    }
    return false;
  }

  public consumeMouseDelta(): { x: number; y: number } {
    const x = this.mouseDeltaX;
    const y = this.mouseDeltaY;
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return { x, y };
  }

  public endFrame(): void {
    this.justPressed.clear();
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.targetElement.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
  }
}
