'use client';

import { useState, type ReactNode, type ThHTMLAttributes } from 'react';

export type SortValue = string | number | boolean | null | undefined;
type Get<T> = (row: T) => SortValue;

const empty = (v: SortValue) => v === null || v === undefined || v === '' || Number.isNaN(v);
/** Text by alphabet (numbers inside it by value, so 9 comes before 10), dates as YYYY-MM-DD, numbers by size. */
const compare = (a: SortValue, b: SortValue) => (typeof a === 'string' && typeof b === 'string'
  ? a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  : Number(a) - Number(b));

/**
 * Sorting for a list: `th` makes a column heading that sorts, `rows` puts the rows in the chosen order. First click
 * ascending, second descending, third back to the list's own order. Rows without a value always come last.
 *
 *   const sort = useSort<Ship>();
 *   <thead><tr>{sort.th('Ship', (v) => v.name)}</tr></thead>
 *   <tbody>{sort.rows(list).map(…)}</tbody>
 *
 * The headings have to be drawn before the rows, as in any table: `rows` uses the values of the chosen heading.
 */
export function useSort<T>() {
  const [by, setBy] = useState<{ col: string; desc: boolean } | null>(null);
  const cols = new Map<string, Get<T>>();
  const next = (col: string) => setBy(by?.col !== col ? { col, desc: false } : by.desc ? null : { col, desc: true });
  return {
    /** Whether a column is chosen: the list is then not in its own order. */
    on: !!by,
    th: (col: string, get: Get<T>, { extra, label, ...rest }: { extra?: ReactNode; label?: ReactNode } & ThHTMLAttributes<HTMLTableCellElement> = {}) => {
      cols.set(col, get);
      const dir = by?.col === col ? (by.desc ? 'desc' : 'asc') : null;
      return (
        <th {...rest} aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
          <span className="th-in">
            <button type="button" className={`th-sort${dir ? ` ${dir}` : ''}`} onClick={() => next(col)} title={dir === 'asc' ? 'Sort the other way round' : dir ? 'Back to the usual order' : `Sort by ${col.toLowerCase()}`}>
              {label ?? col}
              <svg aria-hidden="true" width="8" height="12" viewBox="0 0 8 12"><path className="up" d="M4 1l3 4H1z" /><path className="dn" d="M4 11L1 7h6z" /></svg>
            </button>{extra}
          </span>
        </th>
      );
    },
    rows: (list: readonly T[]): T[] => {
      const get = by ? cols.get(by.col) : undefined;
      if (!by || !get) return [...list];
      return list.map((row) => ({ row, v: get(row) })).sort((a, b) => {
        const x = empty(a.v), y = empty(b.v);
        if (x || y) return Number(x) - Number(y);
        return compare(a.v, b.v) * (by.desc ? -1 : 1);
      }).map((x) => x.row);
    },
  };
}
