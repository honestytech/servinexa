import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from "@fluentui/react-components";

// Servinexa Indigo: the public identity ramp, from deep ink to a pale tint.
export const servinexaBrand: BrandVariants = {
  10: "#08081c",
  20: "#121236",
  30: "#1b1a52",
  40: "#24226c",
  50: "#2d2a86",
  60: "#3631a0",
  70: "#3f3abb",
  80: "#4a45cf",
  90: "#5d59d9",
  100: "#7a77e6",
  110: "#8f8cf0",
  120: "#a6a4f4",
  130: "#bdbcf7",
  140: "#d4d3fa",
  150: "#e8e7fc",
  160: "#f5f5fe",
};

export const servinexaFonts = {
  text: 'system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif',
  display:
    'system-ui, -apple-system, "Segoe UI Variable Display", "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", Menlo, Consolas, monospace',
} as const;

const typography: Partial<Theme> = {
  fontFamilyBase: servinexaFonts.text,
  fontFamilyMonospace: servinexaFonts.mono,
};

export const publicLightTheme: Theme = {
  ...createLightTheme(servinexaBrand),
  ...typography,
  colorNeutralForeground1: "#14162b",
  colorNeutralForeground2: "#454a60",
  colorNeutralForeground3: "#5a5f75",
  colorNeutralBackground1: "#ffffff",
  colorNeutralBackground1Hover: "#f4f5fa",
  colorNeutralBackground1Pressed: "#e9ebf3",
  colorNeutralBackground2: "#f6f7fb",
  colorNeutralBackground2Hover: "#eef0f6",
  colorNeutralBackground2Pressed: "#e4e7f0",
  colorNeutralBackground3: "#eef0f6",
  colorNeutralStroke1: "#c9cddb",
  colorNeutralStroke2: "#e2e5ee",
  colorNeutralBackgroundInverted: "#12142b",
  colorNeutralForegroundInverted: "#ffffff",
};

export const publicDarkTheme: Theme = {
  ...createDarkTheme(servinexaBrand),
  ...typography,
  colorNeutralForeground1: "#f3f4f8",
  colorNeutralForeground2: "#c9ccd8",
  colorNeutralForeground3: "#a3a7ba",
  colorNeutralBackground1: "#0e1020",
  colorNeutralBackground1Hover: "#1a1d30",
  colorNeutralBackground1Pressed: "#13162a",
  colorNeutralBackground1Selected: "#1d2135",
  colorNeutralBackground2: "#151829",
  colorNeutralBackground2Hover: "#1d2134",
  colorNeutralBackground2Pressed: "#121524",
  colorNeutralBackground3: "#1c2033",
  colorNeutralCardBackground: "#151829",
  colorNeutralCardBackgroundHover: "#1c2033",
  colorNeutralCardBackgroundPressed: "#121524",
  colorSubtleBackgroundHover: "#1d2135",
  colorSubtleBackgroundPressed: "#171a2c",
  colorNeutralStroke1: "#41475f",
  colorNeutralStroke2: "#2a2f45",
  colorBrandForeground1: servinexaBrand[110],
  colorBrandForeground2: servinexaBrand[120],
  colorBrandForegroundLink: servinexaBrand[110],
  colorBrandForegroundLinkHover: servinexaBrand[120],
};
