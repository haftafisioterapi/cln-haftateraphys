import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  "cursor-pointer group/button inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-xs font-semibold whitespace-nowrap transition-all outline-none select-none sm:text-[13px] focus-visible:border-input-focus focus-visible:ring-4 focus-visible:ring-input-ring active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'cursor-pointer bg-[var(--hafta-300)] font-bold text-[var(--hafta-ink)]  hover:bg-[var(--hafta-400)]',
        outline:
          'cursor-pointer border-border bg-background hover:bg-accent hover:text-accent-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        secondary:
          'cursor-pointer bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'cursor-pointer hover:bg-accent hover:text-accent-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground dark:hover:bg-accent/50',
        destructive:
          'cursor-pointer bg-[var(--hafta-red-600)] text-[#ffffff] hover:bg-[var(--hafta-red-500)] focus-visible:border-[var(--hafta-red-400)] focus-visible:ring-[var(--hafta-red-300)]',
        link: 'text-[var(--hafta-org-700)] underline-offset-4 hover:underline',
      },
      size: {
        default: 'cursor-pointer h-11 gap-2 px-4 sm:px-5 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
        xs: "cursor-pointer h-8 gap-1.5 rounded-full px-3 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "cursor-pointer h-11 gap-2 rounded-full px-4 [&_svg:not([class*='size-'])]:size-4",
        lg: 'cursor-pointer h-11 gap-2 px-4 sm:px-5 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
        icon: 'size-11',
        'icon-xs':
          "size-8 rounded-full [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-11 rounded-full',
        'icon-lg': 'size-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
