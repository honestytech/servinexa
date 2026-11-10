import {
  render as renderReact,
  type RenderOptions,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { LocaleProvider } from "../lib/i18n";
import { NotificationProvider } from "../components/ui";

function TestProvider({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <FluentProvider theme={webLightTheme}>
        <NotificationProvider>{children}</NotificationProvider>
      </FluentProvider>
    </LocaleProvider>
  );
}

export function render(element: ReactElement, options?: RenderOptions) {
  return renderReact(element, { wrapper: TestProvider, ...options });
}
import { FluentProvider, webLightTheme } from "@fluentui/react-components";
