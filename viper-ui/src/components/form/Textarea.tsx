import * as React from "react"
import { cn } from "@/lib/utils"

interface TextareaFieldProps extends React.ComponentProps<"textarea"> {
  id?: string;
  name?: string;
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  rows?: number;
  className?: string;
  disabled?: boolean;
  required?: boolean;
}

function TextareaField({ 
  className, 
  id,
  name,
  value,
  onChange,
  placeholder,
  rows = 3,
  disabled,
  required,
  ...props 
}: TextareaFieldProps) {
  return (
    <textarea
      id={id}
      name={name}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      rows={rows}
      disabled={disabled}
      required={required}
      data-slot="textarea"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground",
        "flex w-full min-w-0 rounded-lg border border-gray-300 bg-white",
        "px-4 py-3 text-sm",
        "shadow-sm transition-all duration-200",
        "placeholder:text-gray-400",
        "hover:border-gray-400 hover:shadow-md",
        "focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500",
        "disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed disabled:border-gray-200",
        // "dark:bg-darkmode-800 dark:border-gray-700 dark:text-white dark:placeholder:text-gray-500",
        // "dark:hover:border-gray-600 dark:focus:border-indigo-400",
        // File input styles
        "file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:mr-4",
        // Invalid state
        "aria-invalid:ring-red-500/20 aria-invalid:border-red-500",
        "dark:aria-invalid:ring-red-500/40 dark:aria-invalid:border-red-500",
        "resize-y",
        className
      )}
      {...props}
    />
  )
}

export { TextareaField }

