import { useState } from 'react';
import type { Page } from '../api/types';

export interface Pager {
  cursor: string | undefined;
  number: number;
  next: (page: Page) => void;
  previous: () => void;
}

/** Remembers the cursors of earlier pages. A cursor belongs to its filters, so a new key restarts. */
export function usePager(filterKey: string): Pager {
  const [state, setState] = useState<{ key: string; cursors: string[] }>({
    key: filterKey,
    cursors: [],
  });
  const cursors = state.key === filterKey ? state.cursors : [];
  return {
    cursor: cursors.at(-1),
    number: cursors.length + 1,
    next: (page) => {
      if (page.nextCursor !== null) {
        setState({ key: filterKey, cursors: [...cursors, page.nextCursor] });
      }
    },
    previous: () => {
      setState({ key: filterKey, cursors: cursors.slice(0, -1) });
    },
  };
}
