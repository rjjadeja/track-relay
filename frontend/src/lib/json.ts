/** Indents JSON for reading. Text that is not JSON stays as it is. */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Event type and tracking number of a webhook body, which may be any text. */
export function describeWebhook(body: string): { type: string; trackingNumber: string | null } {
  try {
    const parsed = JSON.parse(body) as {
      type?: unknown;
      data?: { shipment?: { trackingNumber?: unknown } };
    } | null;
    const number = parsed?.data?.shipment?.trackingNumber;
    return {
      type: typeof parsed?.type === 'string' ? parsed.type : 'Unknown message',
      trackingNumber: typeof number === 'string' ? number : null,
    };
  } catch {
    return { type: 'Not JSON', trackingNumber: null };
  }
}
