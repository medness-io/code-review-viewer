import React from "react";

interface IconProps {
  size?: number;
  className?: string;
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
});

export const IconSwitch = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 5.5h10M10.5 3 13 5.5 10.5 8M13 10.5H3M5.5 8 3 10.5 5.5 13" />
  </svg>
);

export const IconRefresh = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M13 8a5 5 0 1 1-1.35-3.42" />
    <path d="M13 3v2.5h-2.5" />
  </svg>
);

export const IconSidebarLeft = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="2" y="2.5" width="12" height="11" rx="1.8" />
    <path d="M6 2.5v11" />
  </svg>
);

export const IconChevronLeft = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M9.75 3.75 5.5 8l4.25 4.25" />
  </svg>
);

export const IconChevronRight = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6.25 3.75 10.5 8l-4.25 4.25" />
  </svg>
);

export const IconChevronDown = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3.75 6 8 10.25 12.25 6" />
  </svg>
);

export const IconChevronUp = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3.75 10 8 5.75 12.25 10" />
  </svg>
);

export const IconSkipForward = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3.5 3.75 9 8l-5.5 4.25V3.75Z" />
    <path d="M12 3.75v8.5" />
  </svg>
);

export const IconCheck = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3.25 8.5 6.5 11.75 12.75 4.5" />
  </svg>
);

export const IconPlus = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M8 3.25v9.5M3.25 8h9.5" />
  </svg>
);

export const IconComment = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5L3.5 13.75V11.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z" />
  </svg>
);

export const IconWrap = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M2.5 4h11M2.5 8h8.5a2 2 0 1 1 0 4H9" />
    <path d="M10.5 10.5 9 12l1.5 1.5M2.5 12h4" />
  </svg>
);

export const IconFileFull = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 2.5h5.5L12.5 5.5v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" />
    <path d="M9.5 2.5v3h3M5.5 8.5h5M5.5 11h3.5" />
  </svg>
);

export const IconExternal = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    <path d="M11.5 9v3.5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1H7" />
  </svg>
);

export const IconKeyboard = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="1.75" y="3.75" width="12.5" height="8.5" rx="1.5" />
    <path d="M4.25 6.5h.5M7 6.5h.5M9.75 6.5h.5M11.75 6.5h.01M4.25 9.5h7.5" />
  </svg>
);

export const IconClose = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);

export const IconSliders = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
    <circle cx="5.5" cy="4.5" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="6.5" cy="11.5" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

export const IconSettings = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M12.9 9.7a1.1 1.1 0 0 0 .22 1.21l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.21-.22 1.1 1.1 0 0 0-.67 1.01v.11a1.33 1.33 0 1 1-2.67 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.21.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.21 1.1 1.1 0 0 0-1.01-.67h-.11a1.33 1.33 0 1 1 0-2.67h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.21l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.21.22h.05a1.1 1.1 0 0 0 .67-1.01v-.11a1.33 1.33 0 1 1 2.67 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.21-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.21v.05a1.1 1.1 0 0 0 1.01.67h.11a1.33 1.33 0 1 1 0 2.67h-.06a1.1 1.1 0 0 0-1.01.67Z" />
  </svg>
);

export const IconExpandAll = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 6.5 8 3.5l3 3" />
    <path d="M5 9.5 8 12.5l3-3" />
  </svg>
);

export const IconCollapseAll = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 3.5 8 6.5l3-3" />
    <path d="M5 12.5 8 9.5l3 3" />
  </svg>
);

export const IconHint = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M8 2.2a3.8 3.8 0 0 0-2.1 6.95c.4.28.6.7.6 1.15v.45h3v-.45c0-.45.2-.87.6-1.15A3.8 3.8 0 0 0 8 2.2Z" />
    <path d="M6.5 12.75h3" />
  </svg>
);

export const IconNote = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="2.5" y="2.25" width="11" height="11.5" rx="1.5" />
    <path d="M5 5.75h6M5 8.25h6M5 10.75h3.5" />
  </svg>
);

export const IconGitDiff = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2" />
    <path d="M8 4.75v3.5M6.25 6.5h3.5M6.25 10.75h3.5" />
  </svg>
);

export const IconFolderTree = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M2.5 3.5h4.5l1.2 1.5h5.3v2.5" />
    <path d="M4.5 7.5v5.5h3" />
    <path d="M4.5 10.25h3" />
    <rect x="7.5" y="9" width="6" height="2.5" rx="0.75" />
    <rect x="7.5" y="12" width="4.5" height="2" rx="0.6" />
  </svg>
);

export const IconChapters = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 4.25h1.2M6.5 4.25h6.5" />
    <path d="M3 8h1.2M6.5 8h6.5" />
    <path d="M3 11.75h1.2M6.5 11.75h4.5" />
  </svg>
);

export const IconAsk = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M6.25 6.3a1.85 1.85 0 0 1 3.55.7c0 1.15-1.3 1.45-1.65 2.15-.1.2-.15.4-.15.65" />
    <circle cx="8" cy="11.6" r="0.65" fill="currentColor" stroke="none" />
  </svg>
);

export const IconLayoutUnified = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="2.25" y="2.5" width="11.5" height="11" rx="1.6" />
    <path d="M4.75 6h6.5M4.75 8.5h6.5M4.75 11h4.5" />
  </svg>
);

export const IconLayoutSplit = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="2.25" y="2.5" width="11.5" height="11" rx="1.6" />
    <path d="M8 2.5v11" />
    <path d="M4.25 6h2M4.25 9h2M9.75 6h2M9.75 9h2" />
  </svg>
);
