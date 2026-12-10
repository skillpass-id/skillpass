import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface HelpTipProps {
  text: string;
  shortcut?: string;
}

interface TipCoords {
  left: number;
  top: number;
  placement: "above" | "below";
}

export const HelpTip: React.FC<HelpTipProps> = ({ text, shortcut }) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TipCoords>({
    left: 16,
    top: 16,
    placement: "below",
  });
  const timerRef = useRef<number | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLSpanElement | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const computeCoords = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popupWidth = Math.min(300, Math.max(220, window.innerWidth - 24));
    const centerX = rect.left + rect.width / 2;
    const left = Math.max(
      12,
      Math.min(window.innerWidth - popupWidth - 12, centerX - popupWidth / 2)
    );
    const placeBelow = rect.top < 175;
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;
    setCoords({
      left,
      top,
      placement: placeBelow ? "below" : "above",
    });
  }, []);

  useEffect(() => {
    return clearTimer;
  }, []);

  useEffect(() => {
    if (!open) return;
    computeCoords();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        btnRef.current?.contains(target) ||
        popupRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onScrollOrResize = () => {
      computeCoords();
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, computeCoords]);

  const handleMouseEnter = () => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      computeCoords();
      setOpen(true);
    }, 250);
  };

  const handleMouseLeave = () => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 120);
  };

  return (
    <span
      className="help-tip-wrap"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        ref={btnRef}
        type="button"
        className={`help-tip-btn ${open ? "active" : ""}`}
        aria-label={text}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearTimer();
          computeCoords();
          setOpen((v) => !v);
        }}
      >
        ?
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            ref={popupRef}
            className={`help-tip-popup ${coords.placement === "above" ? "above" : "below"}`}
            role="tooltip"
            style={{
              left: coords.left,
              top: coords.top,
              transform: coords.placement === "above" ? "translateY(-100%)" : "none",
            }}
            onMouseEnter={clearTimer}
            onMouseLeave={handleMouseLeave}
            onClick={(e) => e.stopPropagation()}
          >
            <span className="help-tip-text">{text}</span>
            {shortcut && (
              <span className="help-tip-shortcut">
                <kbd>{shortcut}</kbd>
              </span>
            )}
          </span>,
          document.body
        )}
    </span>
  );
};
