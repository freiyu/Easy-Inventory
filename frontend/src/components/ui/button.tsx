import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center ezi-press rounded-lg border bg-clip-padding text-(length:--text-label) font-(weight:--weight-strong) whitespace-nowrap outline-none select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-danger-icon [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary font-(weight:--weight-bold) text-primary-foreground hover:bg-primary-hover",
        outline:
          "border-border bg-card text-heading hover:bg-accent aria-expanded:bg-accent",
        secondary:
          "border-border bg-card text-heading hover:bg-accent aria-expanded:bg-accent",
        ghost:
          "border-transparent hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "border-danger-icon bg-danger-soft font-(weight:--weight-bold) text-danger-icon hover:bg-destructive hover:text-destructive-foreground active:bg-destructive-active active:text-destructive-foreground",
        link: "border-transparent text-link underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-(--control-height) gap-2 px-4.5 has-data-[icon=inline-end]:pr-3.5 has-data-[icon=inline-start]:pl-3.5",
        xs: "h-7 gap-1 px-2.5 in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-(--control-height) min-w-(--control-height) gap-1.5 px-3.5 in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-(--auth-input-height) gap-2 px-5",
        icon: "size-(--control-height)",
        "icon-xs":
          "size-7 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "h-(--control-height) w-9",
        "icon-lg": "size-(--auth-input-height)",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
