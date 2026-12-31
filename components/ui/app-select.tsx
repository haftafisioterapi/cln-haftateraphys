'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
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
  selectedLabel?: string;
  description?: string;
  metadata?: string;
  disabled?: boolean;
  icon?: ReactNode;
};

export type AppSelectGroup = {
  label: string;
  icon?: ReactNode;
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
  searchable?: boolean;
  searchPlaceholder?: string;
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
  searchable = false,
  searchPlaceholder = 'Cari opsi…',
  'aria-label': ariaLabel,
}: AppSelectProps) {
  const allOptions = groups?.flatMap((group) => group.options) ?? options;
  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : internalValue;
  const selected = allOptions.find((option) => option.value === currentValue);
  const normalizedSearch = search.trim().toLocaleLowerCase('id-ID');
  const visibleOptions = useMemo(() => allOptions.filter((option) => !normalizedSearch ||
    [option.label, option.selectedLabel, option.description, option.metadata]
      .some((text) => text?.toLocaleLowerCase('id-ID').includes(normalizedSearch))), [allOptions, normalizedSearch]);
  const visibleGroups = groups?.map((group) => ({
    ...group,
    options: group.options.filter((option) => !normalizedSearch ||
      [option.label, option.selectedLabel, option.description, option.metadata]
        .some((text) => text?.toLocaleLowerCase('id-ID').includes(normalizedSearch))),
  })).filter((group) => group.options.length > 0);

  function selectOption(nextValue: string) {
    if (!isControlled) setInternalValue(nextValue);
    onChange?.(nextValue);
  }

  return (
    <div className={cn('relative w-full', className)}>
      <Select
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setSearch('');
        }}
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
            {selected ? <span className="flex min-w-0 items-center gap-2">{selected.icon}<span className="truncate">{selected.selectedLabel ?? selected.label}</span></span> : placeholder}
          </SelectValue>
        </SelectTrigger>

        <SelectContent
          align={align === 'right' ? 'end' : 'start'}
          sideOffset={6}
          className={cn('w-(--anchor-width) min-w-(--anchor-width)', menuClassName)}
          contentHeader={searchable ? (
            <div className="sticky top-0 z-10 bg-popover px-1.5 pb-1.5 pt-1.5">
              <div className="relative">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault();
                      const trigger = event.currentTarget.closest('[data-slot="select-content"]')?.parentElement?.querySelector<HTMLButtonElement>('[data-slot="select-trigger"]');
                      trigger?.focus();
                    }
                  }}
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  className="h-9 rounded-lg pl-8 text-xs"
                />
              </div>
            </div>
          ) : undefined}
        >
          {visibleOptions.length === 0 ? (
            <div className="px-3 py-2.5 text-xs leading-relaxed text-stone-500">{allOptions.length ? 'Tidak ada opsi yang cocok.' : emptyMessage}</div>
          ) : visibleGroups ? (
            visibleGroups.map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel className="flex items-center gap-1.5">{group.icon}{group.label}</SelectLabel>
                {group.options.map((option) => (
                  <OptionItem key={option.value} option={option} />
                ))}
              </SelectGroup>
            ))
          ) : (
            visibleOptions.map((option) => <OptionItem key={option.value} option={option} />)
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function OptionItem({ option }: { option: AppSelectOption }) {
  const detailed = Boolean(option.description || option.metadata);
  return (
    <SelectItem
      value={option.value}
      disabled={option.disabled}
      className={detailed ? 'items-start py-2.5' : undefined}
      itemTextClassName={detailed ? 'overflow-visible text-clip whitespace-normal' : undefined}
    >
      <span className={detailed ? 'flex min-w-0 items-start gap-2.5' : 'flex min-w-0 items-center gap-2.5'}>
        {option.icon ? <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center [&_svg]:h-4 [&_svg]:w-4">{option.icon}</span> : null}
        <span className="min-w-0 flex-1">
          <span className="block break-words">{option.label}</span>
          {option.description ? <span className="mt-0.5 block text-[11px] font-normal leading-snug text-muted-foreground">{option.description}</span> : null}
          {option.metadata ? <span className="mt-0.5 block text-[10px] font-normal leading-snug text-muted-foreground">{option.metadata}</span> : null}
        </span>
      </span>
    </SelectItem>
  );
}
