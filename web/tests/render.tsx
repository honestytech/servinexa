import {
  render as renderReact,
  type RenderOptions,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { LocaleProvider } from "../lib/i18n";
import { NotificationProvider } from "../components/ui";
import { publicLightTheme } from "../lib/public-theme";

function TestProvider({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <FluentProvider theme={publicLightTheme}>
        <NotificationProvider>{children}</NotificationProvider>
      </FluentProvider>
    </LocaleProvider>
  );
}

export function render(element: ReactElement, options?: RenderOptions) {
  return renderReact(element, { wrapper: TestProvider, ...options });
}
import { FluentProvider } from "@fluentui/react-components";
