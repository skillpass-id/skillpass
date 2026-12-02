import React, { useEffect, useRef, useState } from "react";

interface HelpTipProps {
  text: string;
  shortcut?: string;
}

export const HelpTip: React.FC<HelpTipProps> = ({ text, shortcut }) => {
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLSpanElement | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const handleMouseEnter = () => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, 1000);
  };

  const handleMouseLeave = () => {
    clearTimer();
    setOpen(false);
  };

  return (
    <span
      ref={rootRef}
      className="help-tip-wrap"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        clearTimer();
        setOpen((v) => !v);
      }}
    >
      <button
        type="button"
        className="help-tip-btn"
        aria-label={text}
        onBlur={() => setOpen(false)}
      >
        ?
      </button>
      {open && (
        <span className="help-tip-popup" role="tooltip">
          <span className="help-tip-text">{text}</span>
          {shortcut && (
            <span className="help-tip-shortcut">
              <kbd>{shortcut}</kbd>
            </span>
          )}
        </span>
      )}
    </span>
  );
};
