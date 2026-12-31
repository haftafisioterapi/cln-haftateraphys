'use client';

import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export type AppSelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  icon?: ReactNode;
};

export type AppSelectGroup = {
  label: string;
  options: readonly AppSelectOption[];
};

type AppSelectProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options?: readonly AppSelectOption[];
  groups?: readonly AppSelectGroup[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  /** Kelas tambahan untuk elemen trigger (mis. tinggi mengikuti input di form). */
  triggerClassName?: string;
  menuClassName?: string;
  size?: 'default' | 'sm' | 'compact';
  align?: 'left' | 'right';
  /** Pesan saat tidak ada opsi sama sekali (mis. belum ada pasien terhubung). */
  emptyMessage?: string;
  'aria-label'?: string;
};

const SIZE_CLASS: Record<NonNullable<AppSelectProps['size']>, string> = {
  default: 'h-11 rounded-xl px-3 text-sm',
  sm: 'h-8 rounded-full px-3 text-[11px] font-semibold',
  compact: 'h-9 rounded-lg px-2.5 text-xs font-semibold',
};

/**
 * Select aplikasi (form field).
 *
 * Implementasi memakai primitif `Select` global (shadcn/ui Base UI), bukan
 * dropdown menu: kontrak form (`name`, `value`, `defaultValue`, `required`,
 * `disabled`) dan submission tetap ditangani engine.
 */
export function AppSelect({
  id,
  name,
  value,
  defaultValue,
  onChange,
  options = [],
  groups,
  placeholder = 'Pilih opsi',
  disabled = false,
  required = false,
  className,
  triggerClassName,
  menuClassName,
  size = 'default',
  align = 'left',
  emptyMessage = 'Tidak ada opsi tersedia.',
  'aria-label': ariaLabel,
}: AppSelectProps) {
  const allOptions = groups?.flatMap((group) => group.options) ?? options;
  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : internalValue;
  const selected = allOptions.find((option) => option.value === currentValue);

  function selectOption(nextValue: string) {
    if (!isControlled) setInternalValue(nextValue);
    onChange?.(nextValue);
  }

  return (
    <div className={cn('relative w-full', className)}>
      <Select
        value={currentValue === '' ? null : currentValue}
        onValueChange={(next) => selectOption(next == null ? '' : String(next))}
        name={name}
        required={required}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          aria-label={ariaLabel}
          className={cn(SIZE_CLASS[size], triggerClassName)}
        >
          <SelectValue placeholder={placeholder}>
            {selected ? <span className="flex min-w-0 items-center gap-2">{selected.icon}<span className="truncate">{selected.label}</span></span> : placeholder}
          </SelectValue>
        </SelectTrigger>

        <SelectContent
          align={align === 'right' ? 'end' : 'start'}
          sideOffset={6}
          className={cn('w-(--anchor-width) min-w-(--anchor-width)', menuClassName)}
        >
          {allOptions.length === 0 ? (
            <p className="px-3 py-2.5 text-xs leading-relaxed text-stone-500">{emptyMessage}</p>
          ) : groups ? (
            groups.map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel>{group.label}</SelectLabel>
                {group.options.map((option) => (
                  <OptionItem key={option.value} option={option} />
                ))}
              </SelectGroup>
            ))
          ) : (
            options.map((option) => <OptionItem key={option.value} option={option} />)
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function OptionItem({ option }: { option: AppSelectOption }) {
  return (
    <SelectItem value={option.value} disabled={option.disabled}>
      <>{option.icon}{option.label}</>
    </SelectItem>
  );
}
