import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { ChannelBinding, StudioVersion } from "@servinexa/contracts";
import CanonicalUssdPanel from "../components/canonical-ussd";
import { render } from "./render";

const versions = [
  { id: "original-version", version: 1 },
  { id: "next-version", version: 2 },
] as StudioVersion[];
const binding: ChannelBinding = {
  id: "original-binding",
  name: "Owned service",
  channel: "ussd",
  enabled: true,
  execution_mode: "production",
  service_key: "779",
  version_id: versions[0]!.id,
};

it("lets an owner select, bind and request activation for successive USSD publications and select a rollback", async () => {
  const replacement = {
    ...binding,
    id: "next-binding",
    version_id: versions[1]!.id,
  };
  const request = vi
    .fn()
    .mockImplementation(async (path: string) =>
      path.endsWith("/ussd-bindings")
        ? replacement
        : {
            grants: [],
            state_basis: "recorded",
            grant: null,
            admission: "absent",
          },
    );
  const client = {
    bindings: vi.fn().mockResolvedValue({ items: [binding] }),
    request,
  } as unknown as ControlClient;
  render(
    <CanonicalUssdPanel
      client={client}
      appId="owned-app"
      versions={versions}
      publisher
      editable
      native
      tenant="owner"
      scopedProduction
    />,
  );
  const select = await screen.findByLabelText("USSD published version");
  await waitFor(() => expect(select).toHaveValue(versions[0]!.id));
  expect(select).toBeEnabled();
  expect(await screen.findByText("Scoped Production activation")).toBeVisible();
  fireEvent.change(select, { target: { value: versions[1]!.id } });
  const create = screen.getByRole("button", {
    name: "Create USSD release candidate",
  });
  expect(create).toBeEnabled();
  fireEvent.click(create);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/connect/apps/owned-app/ussd-bindings",
      expect.objectContaining({
        version_id: versions[1]!.id,
        service_key: "779",
      }),
    ),
  );
  await waitFor(() =>
    expect(
      request.mock.calls.some(([path]) =>
        String(path).includes(
          "/bindings/next-binding/publications/next-version",
        ),
      ),
    ).toBe(true),
  );
  fireEvent.change(select, { target: { value: versions[0]!.id } });
  expect(create).toBeDisabled();
  await waitFor(() =>
    expect(
      request.mock.calls.some(([path]) =>
        String(path).includes(
          "/bindings/original-binding/publications/original-version",
        ),
      ),
    ).toBe(true),
  );
});

it("keeps native publication controls read-only without publishing rights", async () => {
  const client = {
    bindings: vi.fn().mockResolvedValue({ items: [binding] }),
  } as unknown as ControlClient;
  render(
    <CanonicalUssdPanel
      client={client}
      appId="owned-app"
      versions={versions}
      publisher={false}
      editable={false}
      native
    />,
  );
  expect(await screen.findByLabelText("USSD published version")).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Create USSD release candidate" }),
  ).toBeDisabled();
});
