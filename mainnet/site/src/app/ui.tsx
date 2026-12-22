export function Icon({ id, cls = "" }: { id: string; cls?: string }) {
  return (
    <svg class={`i ${cls}`} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}

export function Mark({ id, cls = "" }: { id: string; cls?: string }) {
  return (
    <svg class={`mark ${cls}`} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}

export const short = (h: string, head = 6, tail = 4): string => h.slice(0, head) + "…" + h.slice(-tail);
