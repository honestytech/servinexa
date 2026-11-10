import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import HistoryTable from "../components/history-table";
import { TableCell, TableRow } from "../components/ui";
import { Api } from "../lib/api";
import { render } from "./render";

const records = Array.from({ length: 123 }, (_, index) => ({ version: 123 - index }));
function table(api: Api, initialItems = records.slice(0, 50), initialTotal = 123) {
  return <HistoryTable api={api} endpoint="versions" label="Version records" caption="Versions"
    columns={[{ label: "Version", key: "version" }]} initialItems={initialItems} initialTotal={initialTotal}
    defaultSort="version" blocked={false}
    renderRow={item => <TableRow key={item.version}><TableCell>v{item.version}</TableCell></TableRow>} />;
}
function pagedResponse(url: string, total = records.length) {
  const params = new URL(url, "http://fixture").searchParams;
  const offset = Number(params.get("offset")), limit = Number(params.get("limit"));
  const sorted = params.get("order") === "asc" ? [...records].reverse() : records;
  return new Response(JSON.stringify({ items: sorted.slice(0, total).slice(offset, offset + limit), total }));
}

it("pages beyond the initial batch, sorts server-side and changes page size", async () => {
  const fetchMock = vi.fn(async (url: string) => pagedResponse(url));
  vi.stubGlobal("fetch", fetchMock);
  render(table(new Api("test-only")));
  const region = screen.getByRole("region", { name: "Version records" });
  expect(within(region).getAllByRole("cell")).toHaveLength(10);
  fireEvent.click(screen.getByRole("button", { name: "Versions: next page" }));
  await screen.findByText("v113");
  expect(fetchMock.mock.calls[0][0]).toContain("limit=10&offset=10&sort=version&order=desc");
  fireEvent.click(screen.getByRole("button", { name: "Sort Versions by Version" }));
  await screen.findByText("v1");
  expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "ascending");
  fireEvent.change(screen.getByRole("combobox", { name: "Versions: rows per page" }), { target: { value: "25" } });
  await waitFor(() => expect(within(region).getAllByRole("cell")).toHaveLength(25));
  fireEvent.click(screen.getByRole("button", { name: "Versions: last page" }));
  await screen.findByText("v123");
  expect(within(region).getByRole("status")).toHaveTextContent("101–123 of 123 records");
  expect(screen.getByRole("button", { name: "Versions: next page" })).toBeDisabled();
});

it("clamps a page when records were removed on the server", async () => {
  const fetchMock = vi.fn(async (url: string) => pagedResponse(url, 5));
  vi.stubGlobal("fetch", fetchMock);
  render(table(new Api("test-only"), records.slice(0, 20), 20));
  fireEvent.click(screen.getByRole("button", { name: "Versions: next page" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1–5 of 5 records"));
  expect(fetchMock.mock.calls.map(([url]) => new URL(url, "http://fixture").searchParams.get("offset"))).toEqual(["10", "0"]);
});

it("keeps the previous page after a failed request and retries the requested page", async () => {
  const fetchMock = vi.fn(async (url: string) => fetchMock.mock.calls.length === 1
    ? new Response(JSON.stringify({ detail: "Fixture page unavailable" }), { status: 503 })
    : pagedResponse(url));
  vi.stubGlobal("fetch", fetchMock);
  render(table(new Api("test-only")));
  fireEvent.click(screen.getByRole("button", { name: "Versions: next page" }));
  await screen.findByRole("alert");
  expect(screen.getByText("v123")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 13");
  fireEvent.click(screen.getByRole("button", { name: "Retry loading Versions" }));
  await screen.findByText("v113");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("ignores an obsolete page response after refresh", async () => {
  let resolve!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(finish => { resolve = finish; })));
  const api = new Api("test-only");
  const view = render(table(api));
  fireEvent.click(screen.getByRole("button", { name: "Versions: next page" }));
  view.rerender(table(api, [{ version: 200 }], 1));
  await act(async () => resolve(pagedResponse("http://fixture?offset=10&limit=10")));
  expect(screen.getByText("v200")).toBeInTheDocument();
  expect(screen.queryByText("v113")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 1");
});
