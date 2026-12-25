import type { WebhookDelivery } from '../../api/types';

/** One tick per allowed attempt, filled for the ones already used. */
export function Attempts({
  delivery,
}: {
  delivery: Pick<WebhookDelivery, 'attemptCount' | 'maxAttempts' | 'status'>;
}) {
  return (
    <span className="attempts" data-delivery={delivery.status}>
      <span aria-hidden="true">
        {Array.from({ length: delivery.maxAttempts }, (_, index) => (
          <i key={index} className={index < delivery.attemptCount ? 'used' : ''} />
        ))}
      </span>
      {delivery.attemptCount} of {delivery.maxAttempts}
    </span>
  );
}
