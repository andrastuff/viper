import { Calendar, Clock } from "lucide-react";

export const formatDate = (date: Date, locale: string = "en-GB", timeZone: string = "Asia/Jakarta") => {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
};

const daysEn = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const formatDay = (dateString: string | undefined) => {
  const timeZone: string = "Asia/Jakarta"
  if (!dateString) return "--/--/--";

  try {

    const date = new Date(dateString);
    const dayName = daysEn[date.getDay()];

    const datePart = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);

    return `${dayName}, ${datePart}`;
  } catch {
    return "--/--/--";
  }
};

export const formatDayTime = (dateString: string | undefined) => {
  const timeZone: string = "Asia/Jakarta";
  if (!dateString) return "--/--/-- --:--";

  try {
    const date = new Date(dateString);
    const dayName = days[date.getDay()];

    const datePart = new Intl.DateTimeFormat("id-ID", {
      timeZone,
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);

    const timePart = new Intl.DateTimeFormat("id-ID", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);

    return `${dayName}, ${datePart} ${timePart}`;
  } catch {
    return "--/--/-- --:--";
  }
};

export const formatTime = (timeString: string | null | undefined, locale: string = "en-GB", timeZone: string = "Asia/Jakarta") => {
  if (!timeString) return "--:--";
  try {
    const [hours, minutes] = timeString.split(":");
    return `${hours}:${minutes}`;
  } catch {
    return "--:--";
  }
};

export const formatTimeOnly = (dateString: string | undefined) => {
  const timeZone: string = "Asia/Jakarta";
  if (!dateString) return "--:--";

  try {
    const date = new Date(dateString);

    const timePart = new Intl.DateTimeFormat("id-ID", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);

    return timePart;
  } catch {
    return "--:--";
  }
};

export const formatDateTime = (
  date: Date,
  locale: string = "en-GB",
  timeZone: string = "Asia/Jakarta"
) => {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).format(date) + " WIB";
};

const days = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export const formatDateTimeStyle = (
  date: Date,
  timeZone: string = "Asia/Jakarta"
) => {
  // Detect apakah ada jam valid
  const hasTime =
    date.getHours() !== 0 ||
    date.getMinutes() !== 0 ||
    date.getSeconds() !== 0;

  // Nama hari (manual, Indonesia)
  const dayName = days[date.getDay()];

  // Tanggal (Indonesia)
  const datePart = new Intl.DateTimeFormat("id-ID", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);

  // Jam (jika ada)
  const timePart = hasTime
    ? new Intl.DateTimeFormat("id-ID", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date)
    : null;

  return (
    <div className="flex items-start gap-2.5 py-1">
      {/* <div className="mt-0.5 bg-gray-50 rounded-md">
        <Calendar size={12} className="text-indigo-500" />
      </div> */}

      <div className="flex flex-col gap-0.5">
        {/* Hari + Tanggal */}
        <span className="text-sm text-gray-800 leading-none">
          {dayName}, {datePart}
        </span>

        {/* Jam (opsional) */}
        {timePart && (
          <div className="flex items-center mt-1 text-[11px] font-medium text-gray-500">
            <span>{timePart} WIB</span>
          </div>
        )}
      </div>
    </div>
  );
};
export const formatDateStyle = (
  date: Date,
  timeZone: string = "Asia/Jakarta"
) => {

  // Nama hari (manual, Indonesia)
  const dayName = days[date.getDay()];

  // Tanggal (Indonesia)
  const datePart = new Intl.DateTimeFormat("id-ID", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);


  return (
    <div className="flex items-start gap-2.5 py-1">
      {/* <div className="mt-0.5 bg-gray-50 rounded-md">
        <Calendar size={12} className="text-indigo-500" />
      </div> */}

      <div className="flex flex-col gap-0.5">
        {/* Hari + Tanggal */}
        <span className="text-sm text-gray-800 leading-none">
          {dayName}, {datePart}
        </span>
      </div>
    </div>
  );
};

