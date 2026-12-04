import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "cn"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-(--input-height) w-full min-w-0 rounded-xl border border-border bg-card px-3.5 py-1 text-(length:--text-body) transition-colors duration-(--duration-hover) ease-(--ease-out) outline-none file:inline-flex file:h-6 file:border-0 file:bg-card file:text-(length:--text-label) file:font-(weight:--weight-strong) file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 aria-invalid:border-danger-icon",
        type === "file" && "py-3", // browsers put the file button at the top of the box; this centres it
        className
      )}
      {...props}
    />
  )
}

export { Input }
