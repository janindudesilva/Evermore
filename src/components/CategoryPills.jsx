import { useEffect, useRef } from "react";
import { Grid2x2, Shirt, Sparkles, Star, Layers } from "lucide-react";

const icons = {
  All: Grid2x2,
  "New Arrivals": Sparkles,
  Outerwear: Layers,
  Essentials: Shirt,
  Featured: Star,
};

export default function CategoryPills({ categories, active, onChange }) {
  const rowRef = useRef(null);
  const activeRef = useRef(null);

  useEffect(() => {
    const row = rowRef.current;
    const button = activeRef.current;
    if (!button) return;
    const rowBounds = row.getBoundingClientRect();
    const buttonBounds = button.getBoundingClientRect();
    if (buttonBounds.right > rowBounds.right) row.scrollLeft += buttonBounds.right - rowBounds.right;
    else if (buttonBounds.left < rowBounds.left) row.scrollLeft -= rowBounds.left - buttonBounds.left;
  }, [active]);

  return (
    <div ref={rowRef} className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto pb-2 scrollbar-none max-w-full">
      {categories.map((c) => {
        const Icon = icons[c] || Grid2x2;
        const isActive = active === c;
        return (
          <button
            key={c}
            ref={isActive ? activeRef : null}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(c)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs sm:text-sm font-medium border shrink-0 transition-colors ${
              isActive
                ? "bg-moss text-paper border-moss"
                : "bg-card text-ink-soft border-line hover:border-gold/60"
            }`}
          >
            <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
            {c}
          </button>
        );
      })}
    </div>
  );
}
