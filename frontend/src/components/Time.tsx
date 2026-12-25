import { formatDateTime, formatDateTimeSeconds, formatRelative } from '../lib/format';
import { useNow } from '../lib/useNow';

export function RelativeTime({ iso }: { iso: string }) {
  const now = useNow();
  return (
    <time dateTime={iso} title={formatDateTimeSeconds(iso)}>
      {formatRelative(iso, now)}
    </time>
  );
}

export function DateTime({ iso, seconds = false }: { iso: string; seconds?: boolean }) {
  return (
    <time dateTime={iso} title={iso}>
      {seconds ? formatDateTimeSeconds(iso) : formatDateTime(iso)}
    </time>
  );
}
