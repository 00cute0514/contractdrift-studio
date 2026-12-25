import React from "react";

export const BrandMark: React.FC<{ size?: number }> = ({ size = 30 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect width="36" height="36" rx="9" fill="#0D121C" stroke="#2B3954" strokeWidth="1.5" />
    <path
      d="M8.5 12.5H20.5L17 9M20.5 12.5L17 16"
      stroke="#FF9900"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M27.5 23.5H15.5L19 20M15.5 23.5L19 27"
      stroke="#06B6D4"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="26.5" cy="12.5" r="2.75" fill="#F43F5E" />
    <circle cx="9.5" cy="23.5" r="2.75" fill="#10B981" />
  </svg>
);
