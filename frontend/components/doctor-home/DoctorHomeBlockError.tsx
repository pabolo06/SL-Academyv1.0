import { AlertCircle, RefreshCw } from 'lucide-react';

interface DoctorHomeBlockErrorProps {
  message: string;
  retry: () => void;
}

export function DoctorHomeBlockError({ message, retry }: DoctorHomeBlockErrorProps) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-2xl border border-red-200 bg-red-50/70 p-3 dark:border-red-400/20 dark:bg-red-500/10" role="alert">
      <AlertCircle className="mt-0.5 flex-shrink-0 text-red-600 dark:text-red-300" size={18} />
      <div className="min-w-0">
        <p className="break-words text-sm font-black text-[#041329] dark:text-white">{message}</p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 inline-flex items-center gap-2 text-xs font-black text-red-700 hover:underline dark:text-red-200"
        >
          <RefreshCw size={14} />
          Tentar novamente
        </button>
      </div>
    </div>
  );
}
