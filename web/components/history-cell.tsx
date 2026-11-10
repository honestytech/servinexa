import type { ReactNode } from "react";
import { TableCell } from "./ui";

export default function HistoryCell({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <TableCell role="cell">
      <span className="history-cell-label" aria-hidden="true">
        {label}
      </span>
      <div className="history-cell-content">{children}</div>
    </TableCell>
  );
}
