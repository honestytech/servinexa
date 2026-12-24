"use client";

import {
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { CornerDownLeft, Search } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { Modal } from "./ui";

export type JumpItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  run: () => void;
};

const noSubscription = () => () => {};
/** "⌘K" on Apple devices, "Ctrl K" elsewhere; "⌘K" while server rendering. */
export function useJumpShortcutLabel() {
  return useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"),
    () => "⌘K",
  );
}

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Every word of the query must start a word of the label or its hint. */
function matches(item: JumpItem, query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = normalize(`${item.label} ${item.hint ?? ""}`);
  const starts = haystack.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.every(
    (word) =>
      starts.some((start) => start.startsWith(word)) || haystack.includes(word),
  );
}

/**
 * Jump-to palette (⌘K / Ctrl+K): switch app, open a Studio page or jump to a
 * menu step. It only navigates; it never changes data.
 */
export function JumpPalette({
  items,
  onClose,
}: {
  items: JumpItem[];
  onClose: () => void;
}) {
  const { t } = useLocale();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(
    () => items.filter((item) => matches(item, query)).slice(0, 50),
    [items, query],
  );
  const current = Math.min(active, Math.max(results.length - 1, 0));
  const optionId = (index: number) => `${listId}-option-${index}`;

  function choose(item: JumpItem | undefined) {
    if (!item) return;
    onClose();
    item.run();
  }

  return (
    <Modal
      busy={false}
      dismissOnOutside
      frame={false}
      className="jump-palette"
      aria-label={t("Jump to")}
      onClose={onClose}
    >
      <div className="jump-palette-search">
        <Search size={16} aria-hidden="true" />
        <input
          role="combobox"
          aria-label={t("Jump to an app, page or menu step")}
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={results.length ? optionId(current) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("Search apps, pages and menu steps…")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!results.length) return;
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((current + step + results.length) % results.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(results[current]);
            }
          }}
        />
        <kbd>Esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label={t("Results")}>
        {results.map((item, index) => (
          <li
            key={item.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === current}
            data-group-start={
              index === 0 || results[index - 1].group !== item.group
                ? item.group
                : undefined
            }
            onMouseMove={() => setActive(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(item)}
          >
            {item.icon && (
              <span className="jump-palette-icon" aria-hidden="true">
                {item.icon}
              </span>
            )}
            <span className="jump-palette-label">{item.label}</span>
            {item.hint && (
              <span className="jump-palette-hint">{item.hint}</span>
            )}
            <span className="jump-palette-group">{item.group}</span>
            {index === current && (
              <CornerDownLeft
                className="jump-palette-enter"
                size={14}
                aria-hidden="true"
              />
            )}
          </li>
        ))}
      </ul>
      {!results.length && (
        <p className="jump-palette-empty" role="status">
          {t("No app, page or menu step matches “{0}”.", { 0: query })}
        </p>
      )}
      <p className="jump-palette-footer" aria-hidden="true">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> {t("to move")}
        </span>
        <span>
          <kbd>↵</kbd> {t("to open")}
        </span>
      </p>
    </Modal>
  );
}
