"use client";

import { useLocale } from "../lib/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from "lucide-react";
import { type JsonApi, errorMessage } from "../lib/api";
import {
  Button,
  Label,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
} from "./ui";

export type RecordPage<T> = { items: T[]; total?: number };
type Query = {
  limit: number;
  offset: number;
  sort: string;
  order: "asc" | "desc";
};
type Column<T> = { label: string; key?: keyof T & string };

export default function HistoryTable<T>({
  api,
  endpoint,
  label,
  caption,
  columns,
  initialItems,
  initialTotal,
  defaultSort,
  blocked,
  renderRow,
}: {
  api: JsonApi;
  endpoint: string;
  label: string;
  caption: string;
  columns: Column<T>[];
  initialItems: T[];
  initialTotal?: number;
  defaultSort: keyof T & string;
  blocked: boolean;
  renderRow: (item: T) => ReactNode;
}) {
  const { t: ui, number: uiNumber } = useLocale();
  const [query, setQuery] = useState<Query>({
    limit: 10,
    offset: 0,
    sort: defaultSort,
    order: "desc",
  });
  const [items, setItems] = useState(initialItems.slice(0, 10));
  const [total, setTotal] = useState(initialTotal ?? initialItems.length);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const retry = useRef(query);
  useEffect(() => {
    generation.current++;
    setQuery({ limit: 10, offset: 0, sort: defaultSort, order: "desc" });
    setItems(initialItems.slice(0, 10));
    setTotal(initialTotal ?? initialItems.length);
    setLoading(false);
    setError("");
    return () => {
      generation.current++;
    };
  }, [api, initialItems, initialTotal, defaultSort]);

  async function load(next: Query) {
    const current = ++generation.current;
    retry.current = next;
    setLoading(true);
    setError("");
    try {
      const request = (value: Query) =>
        api.request<RecordPage<T>>(
          `/${endpoint}?${new URLSearchParams({
            limit: String(value.limit),
            offset: String(value.offset),
            sort: value.sort,
            order: value.order,
          })}`,
        );
      let result = await request(next);
      if (generation.current !== current) return;
      if (result.total === undefined)
        throw new Error(
          "The API does not support paged records. Refresh after the API is updated.",
        );
      if (next.offset > 0 && next.offset >= result.total) {
        next = {
          ...next,
          offset:
            Math.max(0, Math.ceil(result.total / next.limit) - 1) * next.limit,
        };
        result = await request(next);
        if (generation.current !== current) return;
      }
      if (result.total === undefined)
        throw new Error("Record totals are unavailable.");
      setQuery(next);
      setItems(result.items);
      setTotal(result.total);
    } catch (err) {
      if (generation.current === current) setError(errorMessage(err));
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }
  const disabled = blocked || loading;
  const pages = Math.max(1, Math.ceil(total / query.limit));
  const page = Math.floor(query.offset / query.limit) + 1;
  const localizedColumns = columns.map((column) => ({
    ...column,
    label: ui(column.label),
    id: column.key ?? column.label,
  }));
  const sortable = localizedColumns.filter((column) => column.key);
  const changeSort = (sort: string) =>
    load({
      ...query,
      offset: 0,
      sort,
      order: sort === query.sort && query.order === "asc" ? "desc" : "asc",
    });
  return (
    <div
      className="table-scroll history-table-scroll"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <div className="history-table-controls history-mobile-sort">
        <Label>
          {ui("Sort by")}
          <Select
            aria-label={ui("{0}: sort by", { 0: caption })}
            value={query.sort}
            disabled={disabled}
            onChange={(event) => void changeSort(event.target.value)}
          >
            {sortable.map((column) => (
              <option key={column.key} value={column.key}>
                {column.label}
              </option>
            ))}
          </Select>
        </Label>
        <Label>
          {ui("Order")}
          <Select
            aria-label={ui("{0}: sort order", { 0: caption })}
            value={query.order}
            disabled={disabled}
            onChange={(event) =>
              void load({
                ...query,
                offset: 0,
                order: event.target.value as Query["order"],
              })
            }
          >
            <option value="asc">{ui("Ascending")}</option>
            <option value="desc">{ui("Descending")}</option>
          </Select>
        </Label>
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {ui(error)}
          <Button
            iconOnly
            icon={<RefreshCw />}
            aria-label={ui("Retry loading {0}", { 0: caption })}
            disabled={disabled}
            onClick={() => void load(retry.current)}
          >
            {ui("Try again")}
          </Button>
        </div>
      )}
      <Table
        className="history-table"
        role="table"
        size="medium"
        aria-busy={loading}
      >
        <caption className="sr-only">{caption}</caption>
        <TableHeader role="rowgroup">
          <TableRow role="row">
            {localizedColumns.map((column) => (
              <TableHeaderCell
                key={column.id}
                role="columnheader"
                scope="col"
                aria-label={column.label}
                aside={{
                  children: column.label,
                  className: "history-mobile-column-label",
                }}
                sortable={!!column.key}
                sortDirection={
                  column.key === query.sort
                    ? query.order === "asc"
                      ? "ascending"
                      : "descending"
                    : undefined
                }
                button={
                  column.key
                    ? {
                        "aria-label": ui("Sort {0} by {1}", {
                          0: caption,
                          1: column.label,
                        }),
                        title: ui("Sort by {0}", { 0: column.label }),
                        disabled,
                      }
                    : undefined
                }
                onClick={
                  column.key
                    ? () => {
                        if (!disabled) void changeSort(column.key!);
                      }
                    : undefined
                }
              >
                {column.label}
              </TableHeaderCell>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup">
          {loading || !items.length ? (
            <TableRow role="row">
              <TableCell role="cell" colSpan={columns.length}>
                {loading ? ui("Loading records…") : ui("No records.")}
              </TableCell>
            </TableRow>
          ) : (
            items.map(renderRow)
          )}
        </TableBody>
      </Table>
      <div className="history-pagination">
        <Label>
          {ui("Rows per page")}
          <Select
            aria-label={ui("{0}: rows per page", { 0: caption })}
            value={query.limit}
            disabled={disabled}
            onChange={(event) =>
              void load({
                ...query,
                limit: Number(event.target.value),
                offset: 0,
              })
            }
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {uiNumber(size)}
              </option>
            ))}
          </Select>
        </Label>
        <p className="muted small" role="status">
          {loading
            ? ui("Loading records…")
            : ui("{0}–{1} of {2} records · Page {3} of {4}", {
                0: uiNumber(total ? query.offset + 1 : 0),
                1: uiNumber(query.offset + items.length),
                2: uiNumber(total),
                3: uiNumber(page),
                4: uiNumber(pages),
              })}
        </p>
        <div className="history-page-actions">
          <Button
            iconOnly
            icon={<ChevronFirst />}
            aria-label={ui("{0}: first page", { 0: caption })}
            disabled={disabled || page === 1}
            onClick={() => void load({ ...query, offset: 0 })}
          >
            {ui("First page")}
          </Button>
          <Button
            iconOnly
            icon={<ChevronLeft />}
            aria-label={ui("{0}: previous page", { 0: caption })}
            disabled={disabled || page === 1}
            onClick={() =>
              void load({ ...query, offset: query.offset - query.limit })
            }
          >
            {ui("Previous page")}
          </Button>
          <Button
            iconOnly
            icon={<ChevronRight />}
            aria-label={ui("{0}: next page", { 0: caption })}
            disabled={disabled || page >= pages}
            onClick={() =>
              void load({ ...query, offset: query.offset + query.limit })
            }
          >
            {ui("Next page")}
          </Button>
          <Button
            iconOnly
            icon={<ChevronLast />}
            aria-label={ui("{0}: last page", { 0: caption })}
            disabled={disabled || page >= pages}
            onClick={() =>
              void load({ ...query, offset: (pages - 1) * query.limit })
            }
          >
            {ui("Last page")}
          </Button>
        </div>
      </div>
    </div>
  );
}
