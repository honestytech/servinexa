import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ApplicationsActions from "../components/applications-actions";
import { render } from "./render";

describe("Connections task navigation", () => {
  it("keeps typed API and channel values when switching tasks, with associated panels", () => {
    render(
      <ApplicationsActions
        active
        environment="production"
        apiActions={
          <label>
            API draft
            <input />
          </label>
        }
        channels={
          <label>
            Channel draft
            <input />
          </label>
        }
        status={<p>Unsaved changes</p>}
      />,
    );
    expect(screen.getByRole("tab", { name: "Channels" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.change(screen.getByLabelText("Channel draft"), {
      target: { value: "Keep my channel" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "API actions" }));
    expect(screen.getByRole("tabpanel", { name: "API actions" })).toBeVisible();
    expect(screen.getByLabelText("Channel draft")).not.toBeVisible();
    fireEvent.change(screen.getByLabelText("API draft"), {
      target: { value: "Keep my API" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Channels" }));
    expect(screen.getByLabelText("Channel draft")).toHaveValue(
      "Keep my channel",
    );
    fireEvent.click(screen.getByRole("tab", { name: "API actions" }));
    expect(screen.getByLabelText("API draft")).toHaveValue("Keep my API");
    expect(screen.getByText("Unsaved changes")).toBeVisible();
  });

  it("opens Sandbox on API actions and does not expose a hidden page", () => {
    const view = render(
      <ApplicationsActions
        active
        environment="sandbox"
        apiActions={<p>API setup</p>}
        channels={<p>Channel setup</p>}
        status={null}
      />,
    );
    expect(screen.getByRole("tab", { name: "API actions" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    view.rerender(
      <ApplicationsActions
        active={false}
        environment="sandbox"
        apiActions={<p>API setup</p>}
        channels={<p>Channel setup</p>}
        status={null}
      />,
    );
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.queryByText("Channel setup")).toBeNull();
  });

  it("activates testing tools only on their tab and preserves their draft when hidden", () => {
    const tools = (visible: boolean) => (
      <>
        <label>
          Test draft
          <input />
        </label>
        <output aria-label="Testing active">{String(visible)}</output>
      </>
    );
    const view = render(
      <ApplicationsActions
        active
        environment="sandbox"
        apiActions={<p>API setup</p>}
        channels={tools}
        status={null}
      />,
    );
    expect(screen.getByLabelText("Testing active")).toHaveTextContent("false");
    expect(screen.getByLabelText("Test draft")).not.toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Channels & testing" }));
    expect(screen.getByLabelText("Testing active")).toHaveTextContent("true");
    fireEvent.change(screen.getByLabelText("Test draft"), {
      target: { value: "Keep unsent test" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "API actions" }));
    expect(screen.getByLabelText("Testing active")).toHaveTextContent("false");
    view.rerender(
      <ApplicationsActions
        active={false}
        environment="sandbox"
        apiActions={<p>API setup</p>}
        channels={tools}
        status={null}
      />,
    );
    expect(screen.getByLabelText("Test draft")).toHaveValue("Keep unsent test");
    expect(screen.getByLabelText("Test draft")).not.toBeVisible();
    expect(screen.getByLabelText("Testing active")).toHaveTextContent("false");
  });
});
