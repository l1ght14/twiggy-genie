const STD = {
  veg: {
    box: 'border-emerald-600',
    dot: 'bg-emerald-600',
    label: 'Vegetarian',
  },
  egg: {
    box: 'border-amber-500',
    dot: 'bg-amber-500',
    label: 'Contains egg',
  },
  nonveg: {
    box: 'border-red-600',
    dot: 'bg-red-600',
    label: 'Non-vegetarian',
  },
};

export default function VegMark({ type = 'veg', className = '' }) {
  const meta = STD[type] || STD.nonveg;
  return (
    <span
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] ${meta.box} ${className}`}
      title={meta.label}
      aria-label={meta.label}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
    </span>
  );
}
