type State = 'OPEN' | 'RESOLVED';

const OPTIONS: [State, string][] = [
  ['OPEN', 'Open'],
  ['RESOLVED', 'Resolved'],
];

export function StateTabs({ value, onValue }: { value: State; onValue: (value: State) => void }) {
  return (
    <div className="segmented" role="group" aria-label="State">
      {OPTIONS.map(([option, label]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => {
            onValue(option);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
