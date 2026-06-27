"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { flexRender, Header } from "@tanstack/react-table";
import { cn } from "@/lib/utils";
import TableSortMenu from "./TableSortMenu";

interface DraggableHeaderProps<TData> {
  header: Header<TData, unknown>;
  stickyColumn: string[];
  updateParams?: (params: any) => void;
}

export default function DraggableHeader<TData>({
  header,
  stickyColumn,
  updateParams,
}: DraggableHeaderProps<TData>) {

  const meta = header.column.columnDef.meta as any;

  const isStickyColumn = stickyColumn.includes(header.column.id);

  // Deteksi kolom calendar
  const isCalendarColumn =
    meta?.isAttendanceDay || meta?.isShiftDay || meta?.isActivityDay;

  const isRedDay =
    isCalendarColumn && (meta?.isWeekend || meta?.isHoliday);

  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({
        id: header.column.id,
        disabled: isCalendarColumn || !header.column.getCanSort(),
    });

  const style = {
    transform: isStickyColumn ? undefined : CSS.Transform.toString(transform),
    transition,
  };

  return (
    <th
      ref={setNodeRef}
      style={style}
      {...(!isCalendarColumn ? attributes : {})}
      {...(!isCalendarColumn ? listeners : {})}
      className={cn(
        "px-5 py-5 text-left text-xs font-semibold uppercase tracking-wider",
        !isCalendarColumn && "cursor-move",
        isRedDay ? "bg-red-50 text-red-700" : "text-gray-700",
        isStickyColumn &&
          "sticky left-0 z-20 bg-gradient-to-r from-gray-50 to-gray-100 shadow-[4px_0_6px_-1px_rgba(0,0,0,0.05)] transition-shadow"
      )}
    >
      <TableSortMenu
        column={header.column}
        title={flexRender(
          header.column.columnDef.header,
          header.getContext()
        )}
        onResetSort={() => {
          updateParams?.({
            sort: undefined,
            order: undefined,
            page: 1,
          });
        }}
        isCalendarColumn={isCalendarColumn}
      />

      {header.column.getCanFilter() && (
        <div className="mt-1 h-0.5 w-0 group-hover:w-full bg-indigo-300 transition-all duration-300"></div>
      )}
    </th>
  );
}