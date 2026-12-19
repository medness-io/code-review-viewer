import React from "react";
import { IconClose } from "./Icons";
import { SHORTCUT_ITEMS } from "../utils";

interface ShortcutsModalProps {
  onClose: () => void;
}

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  return (
    <div
      className="shortcuts-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div className="shortcuts-modal" onClick={(e) => e.stopPropagation()}>
        <div className="shortcuts-header">
          <span className="title-main">Keyboard Shortcuts</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title="Close shortcuts (Esc)"
            aria-label="Close"
          >
            <IconClose />
          </button>
        </div>
        <div className="shortcuts-list">
          {SHORTCUT_ITEMS.map((item) => (
            <div key={item.label} className="shortcut-row">
              <span>{item.label}</span>
              <span className="shortcut-keys">
                {item.keys.map((k) => (
                  <kbd key={k} className="kbd">
                    {k}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
