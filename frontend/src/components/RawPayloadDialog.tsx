import { useQuery } from '@tanstack/react-query';
import { queries } from '../api/queries';
import type { TrackingEvent } from '../api/types';
import { CopyButton } from './CopyButton';
import { Dialog } from './Dialog';
import { QueryView, RowsLoading } from './States';
import { DateTime } from './Time';

export function RawPayloadDialog({
  shipmentId,
  event,
  onClose,
}: {
  shipmentId: string;
  event: TrackingEvent;
  onClose: () => void;
}) {
  const payload = useQuery(queries.rawPayload(shipmentId, event.id));
  return (
    <Dialog title="Carrier data" onClose={onClose} wide>
      <QueryView query={payload} loading={<RowsLoading rows={4} />}>
        {(data) => {
          const text = JSON.stringify(data.payload, null, 2);
          return (
            <>
              <p>
                As received by {data.source === 'POLL' ? 'polling' : 'webhook'} on{' '}
                <DateTime iso={data.receivedAt} seconds />. Personal fields are removed before
                storage.
              </p>
              <pre tabIndex={0}>{text}</pre>
              <CopyButton value={text} label="Copy data" />
            </>
          );
        }}
      </QueryView>
    </Dialog>
  );
}
