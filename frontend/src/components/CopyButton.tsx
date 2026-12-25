import { useEffect, useState } from 'react';
import { Button } from './Button';

export function CopyButton({
  value,
  label = 'Copy',
  small = true,
}: {
  value: string;
  label?: string;
  small?: boolean;
}) {
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (result === 'idle') return;
    const timer = setTimeout(() => {
      setResult('idle');
    }, 2_000);
    return () => {
      clearTimeout(timer);
    };
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };
  const text = { idle: label, copied: 'Copied', failed: 'Select and copy it by hand' }[result];
  return (
    <Button small={small} icon={result === 'copied' ? 'check' : 'copy'} onClick={() => void copy()}>
      <span aria-live="polite">{text}</span>
    </Button>
  );
}
