import { useSyncExternalStore } from 'react';
import { toastStore } from './toast';

export function Toasts() {
  const messages = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {messages.map((message) => (
        <p key={message.id} className={message.tone}>
          {message.text}
        </p>
      ))}
    </div>
  );
}
