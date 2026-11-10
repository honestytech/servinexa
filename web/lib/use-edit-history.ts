"use client";

import { useState, type SetStateAction } from "react";

export function useEditHistory<T>(initial: T) {
  const [history, setHistory] = useState({
    present: initial,
    past: [] as T[],
    future: [] as T[],
  });
  const resolve = (value: SetStateAction<T>, current: T) =>
    typeof value === "function"
      ? (value as (previous: T) => T)(current)
      : value;
  return {
    value: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    reset(value: SetStateAction<T>) {
      setHistory((previous) => ({
        present: resolve(value, previous.present),
        past: [],
        future: [],
      }));
    },
    commit(value: SetStateAction<T>) {
      setHistory((previous) => {
        const present = resolve(value, previous.present);
        if (present === previous.present) return previous;
        return {
          present,
          past: [...previous.past.slice(-49), previous.present],
          future: [],
        };
      });
    },
    undo() {
      const present = history.past.at(-1);
      if (present === undefined) return;
      setHistory({
        present,
        past: history.past.slice(0, -1),
        future: [history.present, ...history.future],
      });
      return present;
    },
    redo() {
      const present = history.future[0];
      if (present === undefined) return;
      setHistory({
        present,
        past: [...history.past, history.present],
        future: history.future.slice(1),
      });
      return present;
    },
  };
}
