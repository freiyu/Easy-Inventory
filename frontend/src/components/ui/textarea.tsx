import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-xl border border-border bg-card px-3.5 py-3 text-(length:--text-body) transition-colors duration-(--duration-hover) ease-(--ease-out) outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 aria-invalid:border-danger-icon",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
