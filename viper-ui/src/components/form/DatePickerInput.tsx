"use client";

import React from "react";
import DatePicker from "react-datepicker";
import { Calendar } from "lucide-react";
import { cn } from "@/lib/utils";

interface DatePickerInputProps {
  value?: string;
  name?: string;
  onChange: (value?: string) => void;
  placeholder?: string;
  disabled?: boolean;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
}

export default function DatePickerInput({
  value,
  name,
  onChange,
  placeholder = "Select date",
  disabled,
  minDate,
  maxDate,
  className,
}: DatePickerInputProps) {
  return (
    <div className="relative w-full datepicker-container">
      <DatePicker
        name={name}
        selected={value ? new Date(value) : null}
        onChange={(date: Date | null) => {
          if (!date) {
            onChange(undefined);
            return;
          }

          const yyyy = date.getFullYear();
          const mm = String(date.getMonth() + 1).padStart(2, "0");
          const dd = String(date.getDate()).padStart(2, "0");

          onChange(`${yyyy}-${mm}-${dd}`);
        }}
        dateFormat="yyyy-MM-dd"
        placeholderText={placeholder}
        disabled={disabled}
        minDate={minDate}
        maxDate={maxDate}
        isClearable
        onFocus={(e) => e.target.blur()}
        showMonthDropdown
        showYearDropdown
        dropdownMode="select" // Menggunakan elemen select standar agar lebih mudah diakses
        yearDropdownItemNumber={5} // Menampilkan rentang tahun yang banyak

        scrollableYearDropdown // Memungkinkan scroll pada list tahun

        // Memastikan popper tidak terpotong container
        portalId="root"
        popperPlacement="bottom-start"

        // Tambahkan wrapperClassName w-full agar input mengikuti lebar div
        wrapperClassName="w-full"
        className={cn(
          "w-full bg-white border border-gray-300 placeholder:text-gray-400 hover:border-gray-400 hover:shadow-md rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-700/20 focus:border-indigo-700",
          className
        )}
      />

      {/* Icon Calendar */}
      {!value && (
        <Calendar
          size={18}
          className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
        />
      )}

      {/* Custom CSS untuk merapikan tombol clear (x) bawaan agar tidak bertumpuk dengan icon */}
      <style jsx global>{`

        .react-datepicker__header {
          background: rgba(59, 130, 246, 0.05) !important;
          border-bottom: 1px solid rgba(255, 255, 255, 0.3) !important;
          padding-top: 12px !important;
        }

        .react-datepicker__day--selected, 
        .react-datepicker__day--keyboard-selected {
          background-color: #3b82f6 !important;
          border-radius: 0.5rem !important;
          color: white !important;
        }

        .react-datepicker__day:hover {
          background-color: rgba(59, 130, 246, 0.1) !important;
          border-radius: 0.5rem !important;
        }

        .react-datepicker__current-month, 
        .react-datepicker__day-name {
          color: #1e40af !important;
          font-weight: 600 !important;
        }

        .react-datepicker__navigation {
          top: 12px !important;
        }

        .react-datepicker__close-icon {
          top: 50% !important;
          transform: translateY(-50%) !important; /* Memastikan container tepat di tengah vertikal */
          right: 12px !important; /* Jarak dari kanan */
          height: 100% !important;
          display: flex !important;
          align-items: center !important;
          padding: 0 !important;
        }

        /* Styling bulatan dan karakter 'x' nya */
        .react-datepicker__close-icon::after {
          background-color: #3b82f6 !important;
          opacity: 0.5;
          content: "×" !important; /* Menggunakan karakter perkalian agar lebih proporsional */
          font-size: 14px !important;
          height: 20px !important;
          width: 20px !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          cursor: pointer;
          border-radius: 50% !important;
          
          /* TWEAK POSISI: */
          padding-bottom: 2px !important; /* Menarik teks 'x' naik sedikit ke atas di dalam bulatan */
          line-height: 0 !important;      /* Menghilangkan sisa ruang bawah */
        }

        .react-datepicker__close-icon:hover::after {
          opacity: 1;
        }

        /* STYLING DROPDOWN TAHUN & BULAN */
        .react-datepicker__month-read-view,
        .react-datepicker__year-read-view {
          visibility: visible !important;
        }

        .react-datepicker__header__dropdown {
          margin-top: 10px;
          display: flex;
          justify-content: center;
          gap: 10px;
        }

        .react-datepicker__month-select,
        .react-datepicker__year-select {
          background: rgba(255, 255, 255, 0.2);
          border: 1px solid rgba(255, 255, 255, 0.3);
          border-radius: 6px;
          padding: 2px 5px;
          color: #1e40af;
          outline: none;
          font-weight: 500;
          cursor: pointer;
        }

        /* Styling option di dalam select (tergantung browser, tapi ini membantu) */
        .react-datepicker__month-select option,
        .react-datepicker__year-select option {
          background: #f0f7ff;
          color: #1e40af;
        }

        /* Merapikan posisi arrow navigasi agar tidak tabrakan dengan dropdown */
        .react-datepicker__navigation--next--with-time:not(.react-datepicker__navigation--next--with-today-button) {
          right: 20px;
        }

        /* Memastikan popper kalender memiliki z-index tinggi */
        #root .react-datepicker-popper {
          z-index: 9999 !important;
        }
      `}</style>
    </div>
  );
}
