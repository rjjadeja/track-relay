import type { Page } from '../api/types';
import type { Pager as PagerState } from '../lib/usePager';
import { Button } from './Button';

export function Pager({ page, pager, count }: { page: Page; pager: PagerState; count: number }) {
  if (pager.number === 1 && !page.hasMore) {
    return (
      <p className="pager">
        {count} {count === 1 ? 'row' : 'rows'}
      </p>
    );
  }
  return (
    <nav className="pager" aria-label="Pages">
      <span aria-live="polite">Page {pager.number}</span>
      <Button small icon="previous" disabled={pager.number === 1} onClick={pager.previous}>
        Previous
      </Button>
      <Button
        small
        icon="next"
        disabled={!page.hasMore}
        onClick={() => {
          pager.next(page);
        }}
      >
        Next
      </Button>
    </nav>
  );
}
