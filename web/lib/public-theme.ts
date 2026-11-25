import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from "@fluentui/react-components";
import designTokens from "./design-tokens.json";

const colors = designTokens.color;

export const servinexaBrand: BrandVariants = {
  10: "#0b091c",
  20: "#171336",
  30: "#241d54",
  40: "#302672",
  50: "#3c3090",
  60: "#4536a3",
  70: "#4b3caf",
  80: colors.primary.$value,
  90: colors.violet.$value,
  100: "#7a6ce0",
  110: "#9588ea",
  120: "#afa5f0",
  130: "#c9c1f5",
  140: "#ddd7fa",
  150: colors["violet-soft"].$value,
  160: "#f8f6ff",
};

export const servinexaFonts = {
  text: designTokens.font.body.$value,
  display: designTokens.font.display.$value,
  mono: designTokens.font.mono.$value,
} as const;

const typography: Partial<Theme> = {
  fontFamilyBase: servinexaFonts.text,
  fontFamilyMonospace: servinexaFonts.mono,
  borderRadiusMedium: designTokens.radius.field.$value,
  borderRadiusLarge: designTokens.radius.card.$value,
  borderRadiusXLarge: designTokens.radius.panel.$value,
};

export const publicLightTheme: Theme = {
  ...createLightTheme(servinexaBrand),
  ...typography,
  colorNeutralForeground1: colors.ink.$value,
  colorNeutralForeground2: colors.muted.$value,
  colorNeutralForeground3: colors.muted.$value,
  colorNeutralBackground1: colors.surface.$value,
  colorNeutralBackground1Hover: "#f4f5fa",
  colorNeutralBackground1Pressed: "#e9ebf3",
  colorNeutralBackground2: colors.canvas.$value,
  colorNeutralBackground2Hover: "#eef0f6",
  colorNeutralBackground2Pressed: "#e4e7f0",
  colorNeutralBackground3: "#eef0f6",
  colorNeutralStroke1: colors.control.$value,
  colorNeutralStroke2: colors.line.$value,
  colorNeutralBackgroundInverted: colors.ink.$value,
  colorNeutralForegroundInverted: colors.surface.$value,
  colorBrandForegroundLink: colors.primary.$value,
  colorBrandForegroundLinkHover: "#38308e",
  colorStatusSuccessForeground1: colors.success.$value,
  colorStatusSuccessBackground1: colors["success-soft"].$value,
  colorStatusWarningForeground1: colors.warning.$value,
  colorStatusWarningBackground1: colors["warning-soft"].$value,
  colorStatusDangerForeground1: colors.danger.$value,
  colorStatusDangerBackground1: colors["danger-soft"].$value,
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
