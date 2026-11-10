import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Plus, Save } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { render } from "./render";
import { Badge, Button, StatusBadge, useNotification } from "../components/ui";
import LanguageSwitcher from "../components/language-switcher";
import RequestFields from "../components/request-fields";
import JsonEditor from "../components/json-editor";
import TechnicalDetails from "../components/technical-details";

function NotificationExample() {
  const notify = useNotification();
  return (
    <main>
      <LanguageSwitcher />
      <button
        onClick={() => notify("Draft saved. Nothing has been published.")}
      >
        Notify
      </button>
    </main>
  );
}

describe("action toasts", () => {
  it("replaces repeated messages in Strict Mode rather than filling the toast queue", async () => {
    render(<NotificationExample />, { reactStrictMode: true });
    const trigger = screen.getByRole("button", { name: "Notify" });
    fireEvent.click(trigger);
    await screen.findByRole("listitem", {
      name: "Draft saved. Nothing has been published.",
    });
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(document.querySelectorAll(".fui-Toast")).toHaveLength(1),
    );
  });
  it("shows a dismissible toast outside page content without stealing focus and allows repeated messages", async () => {
    const view = render(<NotificationExample />);
    const trigger = screen.getByRole("button", { name: "Notify" });
    trigger.focus();
    fireEvent.click(trigger);
    const message = await screen.findByText(
      "Draft saved. Nothing has been published.",
      { exact: true },
    );
    expect(message.closest(".fui-Toaster")).not.toBeNull();
    expect(document.querySelector("main .fui-Toast")).toBeNull();
    expect(trigger).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    await waitFor(() =>
      expect(document.querySelector(".fui-Toast")).toBeNull(),
    );
    fireEvent.click(trigger);
    await screen.findByText("Draft saved. Nothing has been published.", {
      exact: true,
    });
    view.rerender(<main>Another workspace</main>);
    await waitFor(() =>
      expect(document.querySelector(".fui-Toast")).toBeNull(),
    );
  });
  it("dismisses a toast when its auto-hide animation completes", async () => {
    render(<NotificationExample />);
    fireEvent.click(screen.getByRole("button", { name: "Notify" }));
    fireEvent.animationEnd(document.querySelector("[data-timer-status]")!);
    await waitFor(() =>
      expect(document.querySelector(".fui-Toast")).toBeNull(),
    );
  });
  it("updates an open toast and its close button when the interface language changes", async () => {
    render(<NotificationExample />);
    fireEvent.click(screen.getByRole("button", { name: "Notify" }));
    await screen.findByText("Draft saved. Nothing has been published.", {
      exact: true,
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    await screen.findByRole("button", { name: "Fermer la notification" });
    expect(
      screen.queryByText("Draft saved. Nothing has been published.", {
        exact: true,
      }),
    ).toBeNull();
  });
});

describe("Fluent status badges", () => {
  it("keeps readable status text and hides decorative icons from assistive technology", () => {
    render(
      <div>
        <StatusBadge status="under_review" />
        <Badge>12 records</Badge>
      </div>,
    );
    const badge = screen.getByText("under review").closest(".fui-Badge")!;
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("12 records")).toBeInTheDocument();
  });
  it("preserves a precise availability label and readable unknown statuses", () => {
    render(
      <>
        <StatusBadge status="unverified">
          AI configured · availability unverified
        </StatusBadge>
        <StatusBadge status="future_state" />
      </>,
    );
    expect(
      screen.getByText("AI configured · availability unverified"),
    ).toBeInTheDocument();
    expect(screen.getByText("future state")).toBeInTheDocument();
  });
});

describe("contextual action button standard", () => {
  it("shows a primary action label by default", () => {
    render(<Button icon={<Save />}>Save draft</Button>);
    const button = screen.getByRole("button", { name: "Save draft" });
    expect(button).toHaveTextContent("Save draft");
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button).not.toHaveClass("action-button--icon");
  });

  describe("REST request field editing", () => {
    it("blocks case-insensitive duplicate headers and invalid secret references until corrected", () => {
      const change = vi.fn();
      const validity = vi.fn();
      render(
        <RequestFields
          label="Headers"
          values={{ "X-Custom": "first" }}
          allowSecrets
          onChange={change}
          onValidityChange={validity}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Add field to Headers" }),
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: "Headers field 2 name" }),
        { target: { value: "x-custom" } },
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Header names must be unique",
      );
      expect(validity).toHaveBeenLastCalledWith(false);
      fireEvent.change(
        screen.getByRole("textbox", { name: "Headers field 2 name" }),
        { target: { value: "X-Other" } },
      );
      fireEvent.change(
        screen.getByRole("combobox", { name: "Headers field 2 source" }),
        { target: { value: "secret" } },
      );
      fireEvent.change(
        screen.getByRole("textbox", { name: "Headers field 2 value" }),
        { target: { value: "not-a-reference" } },
      );
      expect(validity).toHaveBeenLastCalledWith(false);
      fireEvent.change(
        screen.getByRole("textbox", { name: "Headers field 2 value" }),
        { target: { value: "CONNECTOR_CUSTOM" } },
      );
      expect(validity).toHaveBeenLastCalledWith(true);
      expect(change).toHaveBeenLastCalledWith(
        { "X-Custom": "first" },
        { "X-Other": "CONNECTOR_CUSTOM" },
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Remove Headers field 2" }),
      );
      expect(change).toHaveBeenLastCalledWith({ "X-Custom": "first" }, {});
    });

    describe("collapsed technical references", () => {
      it("hides IDs by default, keeps them read-only and copies the exact reference", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const id = `connector_${"a".repeat(32)}`;
        render(
          <TechnicalDetails id={id} label="Connector ID" name="Billing API" />,
        );
        expect(
          screen.getByText("Technical details").parentElement,
        ).not.toHaveAttribute("open");
        fireEvent.click(screen.getByText("Technical details"));
        expect(
          screen.getByRole("textbox", { name: "Connector ID" }),
        ).toHaveValue(id);
        expect(
          screen.getByRole("textbox", { name: "Connector ID" }),
        ).toHaveAttribute("readonly");
        fireEvent.click(
          screen.getByRole("button", {
            name: "Copy Connector ID for Billing API",
          }),
        );
        expect(writeText).toHaveBeenCalledWith(id);
        expect(await screen.findByRole("status")).toHaveTextContent(
          "ID copied.",
        );
      });
      it("leaves the reference selectable when clipboard access is unavailable", async () => {
        vi.stubGlobal("navigator", {});
        render(
          <TechnicalDetails
            id="node_reference"
            label="Node ID"
            name="Welcome"
          />,
        );
        fireEvent.click(screen.getByText("Technical details"));
        fireEvent.click(
          screen.getByRole("button", { name: "Copy Node ID for Welcome" }),
        );
        expect(await screen.findByRole("status")).toHaveTextContent(
          "Select and copy the ID.",
        );
        expect(screen.getByRole("textbox", { name: "Node ID" })).toHaveValue(
          "node_reference",
        );
      });
    });
    it("accepts array and null JSON bodies but rejects non-finite numbers without losing working text", () => {
      const change = vi.fn();
      const validity = vi.fn();
      render(
        <JsonEditor
          label="Body"
          value={{}}
          kind="value"
          onChange={change}
          onValidityChange={validity}
        />,
      );
      const body = screen.getByRole("textbox", { name: "Body" });
      fireEvent.change(body, { target: { value: "[true, null, 3]" } });
      expect(change).toHaveBeenLastCalledWith([true, null, 3]);
      fireEvent.change(body, { target: { value: "null" } });
      expect(change).toHaveBeenLastCalledWith(null);
      fireEvent.change(body, { target: { value: "[1e999]" } });
      expect(validity).toHaveBeenLastCalledWith(false);
      expect(screen.getByRole("alert")).toHaveTextContent(
        "JSON numbers must be finite.",
      );
      expect(body).toHaveValue("[1e999]");
    });
  });
  it("keeps an existing action name and icon while showing the label only in its tooltip", async () => {
    const onClick = vi.fn();
    render(
      <Button iconOnly type="button" onClick={onClick}>
        <Save /> Save draft
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save draft" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    fireEvent.mouseOver(button.parentElement!);
    expect(
      await screen.findByRole("tooltip", { hidden: true }),
    ).toHaveTextContent("Save draft");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it("preserves disabled permissions and contextual names while explaining the restriction on hover", async () => {
    const onClick = vi.fn();
    render(
      <Button
        icon={<Plus />}
        disabled
        aria-label="Add node to this menu"
        title="Editing permission required"
        onClick={onClick}
      >
        Add node
      </Button>,
    );
    const button = screen.getByRole("button", {
      name: "Add node to this menu",
    });
    expect(button).toBeDisabled();
    fireEvent.mouseOver(button.parentElement!);
    expect(
      await screen.findByRole("tooltip", { hidden: true }),
    ).toHaveTextContent("Editing permission required");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
